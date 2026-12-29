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
 * The periods of personal data the database erases by once a day (DATA_RETENTION.md, 20261231890000), in days.
 * guestContacts: the chat a guest opened with the bot, after the visit; the number in the row of the live queue, after the person left it
 *   (the visit made from that row keeps its own number, like any visit).
 * receipts: who booked and who wrote to the chat of a business (an account or an irreversible key); the count and the cost stay. The
 *   same call takes the id of a deleted account out of the statistics at once.
 * serviceRows: finished messages to the team, marks of codes sent to WhatsApp, ended blocks on applications.
 * journals: texts of changed client notes, contacts in applications, decisions of the platform, sign-ins through Telegram.
 * signIns: the journal of the sign-in service; a sign-in left open and used by nobody closes.
 */
export const PERSONAL_DATA_DAYS = { guestContacts: 30, receipts: 90, serviceRows: 30, journals: 365, signIns: 365 } as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Weekly digests (docs/digest/WEEKLY_DIGEST.md): names of overdue regulars are kept 30 days, and emptied for businesses
 * of clients with a pending account deletion. A database without the digest functions counts 0.
 */
export const WEEKLY_DIGEST_NAMES_RETENTION_DAYS = 30;
const codeOf = (error: unknown) => String((error as { code?: string } | null)?.code ?? '');
async function weeklyDigestRetention(client: RetentionClient): Promise<StepOutcome> {
    const { data, error } = await client.rpc('weekly_digest_retention', { p_lapsed_days: WEEKLY_DIGEST_NAMES_RETENTION_DAYS });
    if (error && ['PGRST202', '42883', '42P01'].includes(codeOf(error))) return { data: 0, error: null };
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
    // The periods of personal data. After finalize_due_account_deletions: statistics and lines of the sign-in journal lose an account
    // deleted in this run in the same run.
    { rpc: 'forget_client_traces', params: { p_contact_days: PERSONAL_DATA_DAYS.guestContacts, p_receipt_days: PERSONAL_DATA_DAYS.receipts }, count: 'client_traces_forgotten', error: 'client_traces_error' },
    { rpc: 'prune_service_rows', params: { p_days: PERSONAL_DATA_DAYS.serviceRows }, count: 'service_rows_deleted', error: 'service_rows_error' },
    { rpc: 'forget_old_journals', params: { p_days: PERSONAL_DATA_DAYS.journals }, count: 'old_journals_forgotten', error: 'old_journals_error' },
    { rpc: 'prune_auth_records', params: { p_days: PERSONAL_DATA_DAYS.signIns }, count: 'sign_in_records_deleted', error: 'sign_in_records_error' },
    // After finalize_due_account_deletions, so a request it blocked in this run is handled in the same run. Plain table reads and
    // writes: nothing here needs a migration.
    { task: releaseBlocked, name: 'release_blocked_account_deletions', count: 'blocked_deletions_released', error: 'blocked_deletions_error' },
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
