import { createHash, randomBytes } from 'node:crypto';

import type Anthropic from '@anthropic-ai/sdk';

import { createAssistantClient } from '@/lib/assistant/assistantClient';
import { cabinetAssistantEnabled, assistantModel } from '@/lib/assistant/assistantConfig';
import { getRecipient, type AdminClient } from '@/lib/businessRoleApplicationNotificationService';
import { getEmailFrom, getResendApiKey, getSiteOrigin } from '@/lib/env';
import { escapeHtml } from '@/lib/htmlEscape';
import { logError, logWarn } from '@/lib/log';
import { sendOutboxDelivery } from '@/lib/notifications/outboxTransport';
import { ProviderDeliveryError } from '@/lib/notifications/outboxTypes';
import { listPushTokens, removeInvalidPushToken } from '@/lib/pushTokens';
import { readSectionRows } from '@/lib/sections/businessSections';
import { sendTelegram } from '@/lib/senders/telegram';
import type { DbClient } from '@/lib/supabaseTypes';
import { writeDigestAdvice, type AdviceOutcome } from '@/lib/weeklyDigest/weeklyDigestAdvice';
import { addDays, buildWeeklyDigestData, DigestBuildError, localDate, type DigestBuildResult } from '@/lib/weeklyDigest/weeklyDigestData';
import { buildWeeklyDigestLetter } from '@/lib/weeklyDigest/weeklyDigestEmail';
import type { WeeklyDigest, WeeklyDigestData } from '@/lib/weeklyDigest/weeklyDigestTypes';

/**
 * The weekly digest worker (docs/digest/WEEKLY_DIGEST.md), run by GET /api/cron/weekly-digest every hour:
 *   1. weekly_digest_claim inserts last week's row for every business whose local time is between Monday 08:00 and the
 *      end of Tuesday (unique per business and week: a re-run never builds twice; a missed run is caught up) and leases
 *      the builds that are due (a failed one waits 5 min x 2^(attempts-1));
 *   2. each build reads the numbers (weeklyDigestData), asks the model for the advice line when the global cost guard
 *      allows it (weekly_digest_reserve_advice), records its cost and saves the digest (pending delivery);
 *   3. the delivery sends the e-mail and the push (each only with the owner's setting on), as an outbox: a provider
 *      failure is retried by the next runs, a channel already recorded as delivered is never sent again. The e-mail has
 *      a Resend idempotency key per digest and address; the push has none (Expo has no such key): a worker that loses
 *      its lease after sending a push and before recording it can send that push twice.
 * Everything runs in waves against a deadline; whatever is left waits for the next run. Never throws.
 */

type Admin = Pick<DbClient, 'from' | 'rpc' | 'auth'>;

export const WEEKLY_DIGEST_LIMITS = {
    /** Rows claimed per call. */
    batch: 10,
    /** Builds or deliveries at the same time. */
    concurrency: 4,
    /** No new wave after this (the route's maxDuration is 300 s). */
    budgetMs: 200_000,
    buildLeaseSeconds: 180,
    deliveryLeaseSeconds: 90,
} as const;

export type WeeklyDigestRunResult = {
    claimed: number; built: number; skipped: number; buildFailed: number;
    advice: { written: number; refused: number; failed: number };
    delivered: number; deliverySkipped: number; retried: number; deliveryFailed: number; errors: number;
    hasMore: boolean;
    /** The digest functions are not in this database yet (migration not applied): nothing was done. */
    unavailable?: boolean;
};

export type WeeklyDigestDeps = {
    now?: () => Date;
    /** null: no advice (the deployment has no AI). */
    anthropic?: () => Pick<Anthropic, 'beta'> | null;
    fetchImpl?: typeof fetch;
};

/** SQL NULL for a text argument without a default (the generated types cannot say "nullable"). */
const SQL_NULL = null as unknown as string;

const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883', '42P01']);
const isMissing = (error: unknown) => MISSING_FUNCTION_CODES.has(String((error as { code?: unknown } | null)?.code ?? ''));

/** advice: the advice line an earlier attempt already paid for (reused, no second model call). */
type BuildClaim = { id: string; biz_id: string; week_start: string; lease_token: string; owner_id: string; tz: string; attempts: number; advice?: string | null };
type DeliveryClaim = { id: string; biz_id: string; week_start: string; lease_token: string; attempts: number; unsubscribe_token: string | null };

/** 32 random bytes, base64url (43 characters); the database keeps its SHA-256. */
export function newUnsubscribeToken(): string {
    return randomBytes(32).toString('base64url');
}

export function unsubscribeTokenHash(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}

export const UNSUBSCRIBE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

async function inWaves<T>(items: T[], deadline: number, now: () => number, work: (item: T) => Promise<void>): Promise<number> {
    let done = 0;
    for (let i = 0; i < items.length; i += WEEKLY_DIGEST_LIMITS.concurrency) {
        if (now() > deadline) break;
        await Promise.all(items.slice(i, i + WEEKLY_DIGEST_LIMITS.concurrency).map(work));
        done = Math.min(items.length, i + WEEKLY_DIGEST_LIMITS.concurrency);
    }
    return done;
}

// ------------------------------------------------------------------------------------------------ build

async function ownerLocale(admin: Admin, ownerId: string): Promise<'ru' | 'ky' | 'en'> {
    const { data } = await admin.from('profiles').select('preferred_locale').eq('id', ownerId).maybeSingle();
    const value = (data as { preferred_locale?: unknown } | null)?.preferred_locale;
    return value === 'ky' || value === 'en' ? value : 'ru';
}

/** The advice under the cost guard; null when it is refused, off or fails. The digest never waits on it beyond one call. */
async function adviceFor(admin: Admin, claim: BuildClaim, data: WeeklyDigestData, deps: WeeklyDigestDeps, result: WeeklyDigestRunResult): Promise<string | null> {
    if (claim.advice) return claim.advice;
    const client = deps.anthropic ? deps.anthropic() : (cabinetAssistantEnabled() ? createAssistantClient() : null);
    if (!client) return null;
    const { data: reserved, error } = await admin.rpc('weekly_digest_reserve_advice', { p_id: claim.id, p_lease: claim.lease_token });
    if (error) {
        if (String(error.message ?? '').includes('WEEKLY_DIGEST_LEASE_LOST')) throw new DigestBuildError('lease_lost');
        logWarn('WeeklyDigest', 'Advice reservation failed; the digest goes without it', { digestId: claim.id, code: error.code });
        return null;
    }
    if (reserved !== true) {
        result.advice.refused += 1;
        return null;
    }
    let outcome: AdviceOutcome;
    try {
        outcome = await writeDigestAdvice(client, {
            model: assistantModel(),
            locale: await ownerLocale(admin, claim.owner_id),
            data,
            week: { from: claim.week_start, to: addDays(claim.week_start, 6) },
        });
    } catch {
        outcome = { text: null, model: assistantModel(), usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 0, error: 'api_error' };
    }
    // By the reservation, not the lease: the money is recorded even if this build lost its lease meanwhile, and the text
    // is kept for a later attempt of the same digest.
    const { error: settleError } = await admin.rpc('weekly_digest_settle_advice', {
        p_id: claim.id, p_status: outcome.text ? 'ok' : 'failed', p_model: outcome.model,
        p_input_tokens: outcome.usage.inputTokens, p_output_tokens: outcome.usage.outputTokens,
        p_cache_read_tokens: outcome.usage.cacheReadTokens, p_cache_write_tokens: outcome.usage.cacheWriteTokens,
        p_cost_micro_usd: outcome.costMicroUsd, p_error: outcome.error ?? undefined, p_advice: outcome.text ?? undefined,
    });
    if (settleError) logError('WeeklyDigest', 'Advice cost could not be recorded', { digestId: claim.id, code: settleError.code });
    if (outcome.text) result.advice.written += 1;
    else {
        result.advice.failed += 1;
        // Only the code and the status: never the provider's text or the request.
        logWarn('WeeklyDigest', 'Advice not written; the digest goes without it', { digestId: claim.id, code: outcome.error });
    }
    return outcome.text;
}

async function buildOne(admin: Admin, claim: BuildClaim, deps: WeeklyDigestDeps, result: WeeklyDigestRunResult): Promise<string | null> {
    let built: DigestBuildResult;
    try {
        const now = deps.now ? deps.now() : new Date();
        built = await buildWeeklyDigestData(admin, { bizId: claim.biz_id, ownerId: claim.owner_id, weekStart: claim.week_start, today: localDate(now, claim.tz) });
        const advice = built.empty ? null : await adviceFor(admin, claim, built.data, deps, result);
        const { data: status, error } = await admin.rpc('weekly_digest_save', {
            p_id: claim.id, p_lease: claim.lease_token, p_data: built.empty ? null : built.data, p_advice: advice ?? SQL_NULL,
            p_skip: built.empty, p_unsubscribe_token: built.empty ? SQL_NULL : newUnsubscribeToken(),
        });
        if (error) throw new DigestBuildError(String(error.message ?? '').includes('LEASE_LOST') ? 'lease_lost' : 'save_failed');
        if (status === 'skipped') result.skipped += 1; else result.built += 1;
        return status === 'pending' ? claim.id : null;
    } catch (error) {
        const code = error instanceof DigestBuildError ? error.code : 'build_failed';
        result.buildFailed += 1;
        if (code !== 'lease_lost') {
            const { data: status } = await admin.rpc('weekly_digest_release', { p_id: claim.id, p_lease: claim.lease_token, p_error: code });
            if (status === 'failed') logError('WeeklyDigest', 'Digest could not be built', { digestId: claim.id, bizId: claim.biz_id, code });
            else logWarn('WeeklyDigest', 'Digest build failed; retried by the next run', { digestId: claim.id, code });
        }
        return null;
    }
}

// ------------------------------------------------------------------------------------------------ delivery

type DigestRow = {
    id: string; biz_id: string; week_start: string; created_at: string; data: WeeklyDigestData | null; advice: string | null;
    channels: string[] | null;
};

export function toWeeklyDigest(row: Pick<DigestRow, 'id' | 'week_start' | 'created_at' | 'data' | 'advice'>): WeeklyDigest | null {
    if (!row.data || typeof row.data !== 'object') return null;
    return { ...row.data, id: row.id, week_start: row.week_start, week_end: addDays(row.week_start, 6), created_at: row.created_at, advice: row.advice ?? null };
}

type Outcome = { outcome: 'sent' | 'skipped' | 'retry' | 'failed'; channels: string[]; error?: string };

/** Resend's idempotency key: one per digest and address (lower case), stable across attempts and lease losses. */
export function letterIdempotencyKey(digestId: string, email: string): string {
    return `weekly-digest/${digestId}/${createHash('sha256').update(email.trim().toLowerCase(), 'utf8').digest('hex')}`;
}

async function sendLetter(fetchImpl: typeof fetch, message: { to: string; subject: string; html: string; text: string; unsubscribeUrl: string | null; idempotencyKey: string }):
    Promise<'sent' | 'retry' | 'refused'> {
    const from = getEmailFrom();
    const key = getResendApiKey()?.trim();
    if (!from || !key) return 'retry';
    const headers: Record<string, string> = {};
    if (message.unsubscribeUrl) {
        // RFC 8058 one-click: mail clients POST «List-Unsubscribe=One-Click» (form-encoded) to the API route itself; the
        // letter's body links to the page with a button.
        headers['List-Unsubscribe'] = `<${message.unsubscribeUrl}>`;
        headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }
    try {
        const response = await fetchImpl('https://api.resend.com/emails', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, 'Idempotency-Key': message.idempotencyKey },
            body: JSON.stringify({ from, to: [message.to], subject: message.subject, html: message.html, text: message.text, headers }),
            signal: AbortSignal.timeout(10_000),
        });
        if (response.ok) return 'sent';
        // 409: the same key still in flight or its earlier request not finished: the next attempt replays it.
        return response.status === 409 || response.status === 429 || response.status >= 500 ? 'retry' : 'refused';
    } catch {
        return 'retry';
    }
}

export async function deliverWeeklyDigest(admin: Admin, claim: DeliveryClaim, fetchImpl: typeof fetch = fetch): Promise<Outcome> {
    const channels: string[] = [];
    try {
        const [{ data: row, error }, { data: business, error: bizError }] = await Promise.all([
            admin.from('weekly_digests').select('id,biz_id,week_start,created_at,data,advice,channels').eq('id', claim.id).eq('biz_id', claim.biz_id).maybeSingle(),
            admin.from('businesses').select('name,owner_id,weekly_digest_email,weekly_digest_push').eq('id', claim.biz_id).maybeSingle(),
        ]);
        if (error || bizError) return { outcome: 'retry', channels, error: 'read_failed' };
        const digest = row ? toWeeklyDigest(row as DigestRow) : null;
        const biz = business as { name: string; owner_id: string | null; weekly_digest_email: boolean | null; weekly_digest_push: boolean | null } | null;
        if (!digest || !biz?.owner_id) return { outcome: 'skipped', channels, error: 'no_digest_or_owner' };
        const done = new Set((row as DigestRow).channels ?? []);
        const recipient = await getRecipient(admin as unknown as AdminClient, biz.owner_id, {});
        const origin = getSiteOrigin();
        const token = claim.unsubscribe_token && UNSUBSCRIBE_TOKEN.test(claim.unsubscribe_token) ? claim.unsubscribe_token : null;
        const unsubscribeUrl = token ? `${origin}/weekly-digest/unsubscribe/${token}` : null;
        const oneClickUrl = token ? `${origin}/api/weekly-digest/unsubscribe/${token}` : null;
        const sections = await readSectionRows(admin, claim.biz_id);
        const reportsVisible = !sections?.some((item) => item.section === 'reports' && item.is_on === false);
        const letter = buildWeeklyDigestLetter(digest, { locale: recipient.locale, business: biz.name, origin, unsubscribeUrl, reportsVisible });
        let retry = false;
        let wanted = 0;

        if (!done.has('email') && biz.weekly_digest_email !== false && recipient.canReceiveEmail && recipient.emails.length > 0) {
            wanted += 1;
            let sent = 0;
            for (const email of recipient.emails) {
                const result = await sendLetter(fetchImpl, { to: email, subject: letter.subject, html: letter.html, text: letter.text,
                    unsubscribeUrl: oneClickUrl, idempotencyKey: letterIdempotencyKey(claim.id, email) });
                if (result === 'sent') sent += 1;
                else if (result === 'retry') retry = true;
            }
            if (sent > 0) channels.push('email');
        }

        // Telegram (audit P18): the owner's linked, verified chat with Telegram notifications on, under the same
        // switch as the letter («на почту и в Telegram»). Telegram has no idempotency key: a lost lease after the
        // send can repeat it once, as a push. A message holds 4096 characters.
        if (!done.has('telegram') && biz.weekly_digest_email !== false && recipient.canReceiveTelegram && recipient.telegramId) {
            wanted += 1;
            try {
                await sendTelegram({ chatId: recipient.telegramId, text: escapeHtml(letter.text.slice(0, 3500)) });
                channels.push('telegram');
            } catch (error) {
                // 400/403 (chat gone, bot blocked) is final; anything else is tried again.
                if (!/HTTP 4(00|03)\b/.test(String((error as Error)?.message ?? ''))) retry = true;
            }
        }

        if (!done.has('push') && biz.weekly_digest_push !== false) {
            let tokens: Array<{ token: string }> = [];
            try {
                tokens = await listPushTokens(admin as DbClient, [biz.owner_id]);
            } catch {
                retry = true;
            }
            if (tokens.length > 0) wanted += 1;
            const pushes = await Promise.allSettled(tokens.map(({ token }) => sendOutboxDelivery(`weekly-digest-${claim.id}`, {
                delivery_key: `push:${token}`,
                channel: 'push',
                payload: {
                    to: token, title: letter.pushTitle, body: letter.pushBody,
                    data: { type: 'weekly_digest', bizId: claim.biz_id }, sound: 'default', priority: 'normal', channelId: 'default',
                },
                status: 'pending', sent_at: null, first_attempt_at: null, last_error_code: null,
            }, fetchImpl, { removePushToken: (gone) => removeInvalidPushToken(admin as DbClient, gone) })));
            if (pushes.some((push) => push.status === 'fulfilled')) channels.push('push');
            // Every token refused for a passing reason (rate limit, Expo down, no answer): the next run tries again. A
            // token Expo says is gone or invalid is final.
            else if (pushes.some((push) => push.status === 'rejected'
                && !(push.reason instanceof ProviderDeliveryError && push.reason.outcome === 'failed'))) retry = true;
        }

        const delivered = channels.length + done.size;
        if (retry && channels.length < wanted) return { outcome: 'retry', channels, error: 'provider_unavailable' };
        if (delivered === 0) return { outcome: wanted > 0 ? 'failed' : 'skipped', channels, error: wanted > 0 ? 'provider_refused' : 'no_channel' };
        return { outcome: 'sent', channels };
    } catch {
        return { outcome: 'retry', channels, error: 'delivery_failed' };
    }
}

async function deliverClaims(admin: Admin, claims: DeliveryClaim[], deps: WeeklyDigestDeps, result: WeeklyDigestRunResult, deadline: number, now: () => number) {
    await inWaves(claims, deadline, now, async (claim) => {
        const delivery = await deliverWeeklyDigest(admin, claim, deps.fetchImpl);
        const { data: status, error } = await admin.rpc('weekly_digest_finish_delivery', {
            p_id: claim.id, p_lease: claim.lease_token, p_outcome: delivery.outcome, p_error: delivery.error, p_channels: delivery.channels,
        });
        if (error) {
            result.errors += 1;
            logError('WeeklyDigest', 'Delivery could not be finished', { digestId: claim.id, code: error.code });
            return;
        }
        if (status === 'sent') result.delivered += 1;
        else if (status === 'skipped') result.deliverySkipped += 1;
        else if (status === 'failed') {
            result.deliveryFailed += 1;
            logError('WeeklyDigest', 'Digest delivery failed for good', { digestId: claim.id, cause: delivery.error });
        } else result.retried += 1;
    });
}

// ------------------------------------------------------------------------------------------------ run

export async function runWeeklyDigest(admin: Admin, deps: WeeklyDigestDeps = {}): Promise<WeeklyDigestRunResult> {
    const result: WeeklyDigestRunResult = {
        claimed: 0, built: 0, skipped: 0, buildFailed: 0, advice: { written: 0, refused: 0, failed: 0 },
        delivered: 0, deliverySkipped: 0, retried: 0, deliveryFailed: 0, errors: 0, hasMore: false,
    };
    const clock = () => (deps.now ? deps.now() : new Date()).getTime();
    const deadline = clock() + WEEKLY_DIGEST_LIMITS.budgetMs;

    // 1-2. Builds, batch by batch, until none is due or the time is up.
    while (clock() < deadline) {
        const { data, error } = await admin.rpc('weekly_digest_claim', {
            p_now: new Date(clock()).toISOString(), p_limit: WEEKLY_DIGEST_LIMITS.batch, p_lease_seconds: WEEKLY_DIGEST_LIMITS.buildLeaseSeconds,
        });
        if (error) {
            if (isMissing(error)) return { ...result, unavailable: true };
            result.errors += 1;
            logError('WeeklyDigest', 'Claim failed', { code: error.code });
            break;
        }
        const claims = (Array.isArray(data) ? data : []) as BuildClaim[];
        if (claims.length === 0) break;
        result.claimed += claims.length;
        const ready: string[] = [];
        const done = await inWaves(claims, deadline, clock, async (claim) => {
            const id = await buildOne(admin, claim, deps, result);
            if (id) ready.push(id);
        });
        // A freshly built digest goes out right away (its own claim), not at the next run.
        for (const id of ready) {
            if (clock() > deadline) break;
            const { data: one, error: claimError } = await admin.rpc('weekly_digest_claim_deliveries', {
                p_limit: 1, p_lease_seconds: WEEKLY_DIGEST_LIMITS.deliveryLeaseSeconds, p_id: id,
            });
            if (claimError) { result.errors += 1; continue; }
            await deliverClaims(admin, (Array.isArray(one) ? one : []) as DeliveryClaim[], deps, result, deadline, clock);
        }
        if (done < claims.length) { result.hasMore = true; break; }
    }

    // 3. Retries of earlier deliveries.
    if (clock() < deadline) {
        const { data, error } = await admin.rpc('weekly_digest_claim_deliveries', {
            p_limit: WEEKLY_DIGEST_LIMITS.batch * 2, p_lease_seconds: WEEKLY_DIGEST_LIMITS.deliveryLeaseSeconds,
        });
        if (error) {
            result.errors += 1;
            logError('WeeklyDigest', 'Delivery claim failed', { code: error.code });
        } else {
            const claims = (Array.isArray(data) ? data : []) as DeliveryClaim[];
            await deliverClaims(admin, claims, deps, result, deadline, clock);
            if (claims.length === WEEKLY_DIGEST_LIMITS.batch * 2) result.hasMore = true;
        }
    } else {
        result.hasMore = true;
    }
    return result;
}
