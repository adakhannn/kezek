import { releaseBlockedAccountDeletions } from '@/lib/accountDeletionService';
import { logError } from '@/lib/log';
import type { DbClient } from '@/lib/supabaseTypes';
import { whatsAppAssistantRetention } from '@/lib/whatsappAssistant/privacy';

type Summary = Record<string, number | string>;
type RetentionClient = Pick<DbClient, 'rpc' | 'from' | 'auth'>;
type StepOutcome = { data: unknown; error: { message?: string } | null };

/**
 * Raw analytics_events (page views, booking funnel, sign-in metrics) are kept one year: the owner's
 * decision of 28 Nov 2026. Daily totals already saved in business_daily_stats stay; recalculating a
 * day older than this from raw events would find none.
 */
export const ANALYTICS_EVENTS_RETENTION_DAYS = 365;

/**
 * Accounts deleted within this window get their analytics_events.client_id cleared on every run, so
 * a failed run is caught up by a later one. analytics_events has no foreign key to auth.users.
 */
export const DELETED_ACCOUNT_ANALYTICS_LOOKBACK_DAYS = 30;
const CLIENT_ID_CHUNK = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

/** client_id of analytics events of recently deleted accounts becomes null; the counts stay. */
async function anonymizeDeletedAccountsAnalytics(client: RetentionClient): Promise<StepOutcome> {
    const since = new Date(Date.now() - DELETED_ACCOUNT_ANALYTICS_LOOKBACK_DAYS * DAY_MS).toISOString();
    const { data, error } = await client.from('account_deletion_requests')
        .select('user_id')
        .eq('status', 'completed')
        .gte('completed_at', since);
    if (error) return { data: null, error };
    const ids = (data ?? []).map(row => row.user_id);
    let total = 0;
    for (let start = 0; start < ids.length; start += CLIENT_ID_CHUNK) {
        const chunk = ids.slice(start, start + CLIENT_ID_CHUNK);
        const updated = await client.from('analytics_events').update({ client_id: null }, { count: 'exact' }).in('client_id', chunk);
        if (!updated.error) {
            total += updated.count ?? 0;
            continue;
        }
        // analytics_events_bounded is NOT VALID: an oversized row written before 18 Nov fails any
        // update. Such rows of a deleted account are removed instead of keeping the identifier.
        if (updated.error.code !== '23514') return { data: null, error: updated.error };
        const removed = await client.from('analytics_events').delete({ count: 'exact' }).in('client_id', chunk);
        if (removed.error) return { data: null, error: removed.error };
        total += removed.count ?? 0;
    }
    return { data: total, error: null };
}

/**
 * Weekly digests (docs/digest/WEEKLY_DIGEST.md): names of overdue regulars are kept 30 days, and emptied for businesses
 * of clients with a pending account deletion. A database without the digest functions counts 0.
 */
export const WEEKLY_DIGEST_NAMES_RETENTION_DAYS = 30;
async function weeklyDigestRetention(client: RetentionClient): Promise<StepOutcome> {
    const { data, error } = await client.rpc('weekly_digest_retention', { p_lapsed_days: WEEKLY_DIGEST_NAMES_RETENTION_DAYS });
    if (error && ['PGRST202', '42883', '42P01'].includes(String((error as { code?: string }).code ?? ''))) return { data: 0, error: null };
    return error ? { data: null, error } : { data, error: null };
}

async function cleanupOldAnalyticsEvents(client: RetentionClient): Promise<StepOutcome> {
    const cutoff = new Date(Date.now() - ANALYTICS_EVENTS_RETENTION_DAYS * DAY_MS).toISOString();
    const { count, error } = await client.from('analytics_events').delete({ count: 'exact' }).lt('created_at', cutoff);
    return error ? { data: null, error } : { data: count, error: null };
}

async function releaseBlocked(client: RetentionClient): Promise<StepOutcome> {
    try {
        return { data: await releaseBlockedAccountDeletions(client), error: null };
    } catch (error) {
        // Every write of the release is repeatable; the next run finishes what this one did not.
        logError('DataRetention', 'Blocked account deletions were not released', { error });
        return { data: null, error: { message: 'Blocked account deletions were not released' } };
    }
}

const STEPS = [
    { rpc: 'cleanup_old_api_metrics', params: { p_keep_days: 90 }, count: 'api_metrics_deleted', error: 'api_metrics_error' },
    { rpc: 'cleanup_old_finance_logs', params: { p_keep_days: 365 }, count: 'finance_logs_deleted', error: 'finance_logs_error' },
    { rpc: 'cleanup_old_funnel_events', params: { p_keep_days: 400 }, count: 'funnel_events_deleted', error: 'funnel_events_error' },
    { rpc: 'anonymize_old_bookings_pii', params: { p_older_than_days: 2555 }, count: 'bookings_pii_anonymized', error: 'bookings_pii_error' },
    { rpc: 'anonymize_inactive_profiles_pii', params: { p_inactive_days: 1095 }, count: 'profiles_pii_anonymized', error: 'profiles_pii_error' },
    { rpc: 'cleanup_expired_telegram_mobile_auth_attempts', params: { p_keep_minutes: 1440 }, count: 'telegram_mobile_attempts_deleted', error: 'telegram_mobile_attempts_error' },
    { rpc: 'finalize_due_account_deletions', params: { batch_limit: 50 }, count: 'accounts_deleted', error: 'account_deletions_error' },
    { rpc: 'prune_booking_notifications', params: { p_limit: 100 }, count: 'booking_notification_payloads_pruned', error: 'booking_notification_retention_error' },
    { rpc: 'prune_whatsapp_inbox', params: { p_limit: 100 }, count: 'whatsapp_inbox_payloads_pruned', error: 'whatsapp_inbox_retention_error' },
    // «Помощник» booking drafts of every business (20261231090000): expired drafts lose their phones, a confirm that
    // never finished is settled from the booking receipt, finished drafts go after 30 days.
    { rpc: 'assistant_sweep_booking_drafts', params: { p_limit: 500 }, count: 'assistant_booking_drafts_swept', error: 'assistant_booking_drafts_error' },
    // Conversations with the people of a business (20261231390000): idle for 3 days close, closed ones go after 30 days.
    { rpc: 'client_chat_sweep', params: { p_limit: 500 }, count: 'client_chats_swept', error: 'client_chats_error' },
    // After finalize_due_account_deletions, so a request it blocked or an account it deleted in this
    // run is handled in the same run. Plain table reads and writes: nothing here needs a migration.
    { task: releaseBlocked, name: 'release_blocked_account_deletions', count: 'blocked_deletions_released', error: 'blocked_deletions_error' },
    { task: anonymizeDeletedAccountsAnalytics, name: 'anonymize_deleted_accounts_analytics', count: 'deleted_accounts_analytics_anonymized', error: 'deleted_accounts_analytics_error' },
    { task: cleanupOldAnalyticsEvents, name: 'cleanup_old_analytics_events', count: 'analytics_events_deleted', error: 'analytics_events_error' },
    { task: weeklyDigestRetention, name: 'weekly_digest_retention', count: 'weekly_digest_names_cleared', error: 'weekly_digest_retention_error' },
    { task: whatsAppAssistantRetention, name: 'whatsapp_assistant_retention', count: 'whatsapp_assistant_rows_swept', error: 'whatsapp_assistant_retention_error' },
] as const;

/** Independent cleanup commands keep their own committed results on partial failure. */
export async function runDataRetention({ supabase }: { supabase: RetentionClient }): Promise<
    | { ok: true; data: Summary & { message: string } }
    | { ok: false; error: 'internal'; message: string; status: 500; details: Summary }
> {
    const result: Summary = {};
    for (const step of STEPS) {
        const name = 'rpc' in step ? step.rpc : step.name;
        try {
            const { data, error }: StepOutcome = 'rpc' in step ? await supabase.rpc(step.rpc, step.params) : await step.task(supabase);
            if (error) result[step.error] = error.message || name + ' failed';
            else if (typeof data !== 'number' || !Number.isSafeInteger(data) || data < 0) result[step.error] = 'Cleanup count is unconfirmed';
            else result[step.count] = data;
        } catch (error) {
            // A lost response may follow a committed cleanup. Do not turn it into
            // a zero counter or retry this step inside the same request.
            logError('DataRetention', 'Cleanup step outcome is unconfirmed', { step: name, error });
            result[step.error] = 'Cleanup outcome is unconfirmed';
            return { ok: false, error: 'internal', message: 'Data retention outcome is unconfirmed', status: 500, details: result };
        }
    }
    if (STEPS.some(step => step.error in result)) {
        return { ok: false, error: 'internal', message: 'Some data retention steps failed', status: 500, details: result };
    }
    return { ok: true, data: { message: 'Data retention run completed', ...result } };
}
