/**
 * Supplies («Закупки») notifications through supply_notification_outbox (20261225090000/090100, supplies CONTRACT §5,
 * ARCH_REVIEW B6, I5, I6).
 *
 * The supplies commands enqueue in their own transaction: items_out (an item marked «Закончилось») is appended to
 * the branch's pending row or put in a new row due an hour after the last one sent; enqueue_supply_reminders, called
 * by the booking-notifications cron, queues the reminders (18:00 the day before) and the overdue notice (10:00 after
 * the date). Night rows already wait until 09:00 local. The website sends right after a write
 * (scheduleSupplyNotifications) and the cron retries whatever is still due (runSupplyNotificationWorker).
 *
 * At send time every row is checked again: a reminder whose round is done, moved to another date, of an inactive
 * branch, with reminders off or with the section switched off by the owner (docs/BUSINESS_SECTIONS.md) is skipped; items_out lists only items still pending and «Закончилось», and each
 * recipient gets only the items other people marked (nothing left = nothing sent). Channels: Expo push and Telegram
 * when linked, verified and enabled; each recipient once (sent_user_ids), in their own profiles.preferred_locale.
 * Everything is behind SUPPLIES_ENABLED, and a database without the migration counts as unavailable.
 */
import type { SupplyPushData, SupplyPushEvent } from '@shared-client/supplies';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import type { SupabaseClient } from '@supabase/supabase-js';
import { after } from 'next/server';

import { isQuietHour, nextQuietEnd } from './dayOffNotificationOutbox';
import { notificationLocale, notificationText, type NotificationLocale, type NotificationTextKey } from './notificationText';
import { sendOutboxDelivery } from './outboxTransport';
import { ProviderDeliveryError } from './outboxTypes';

import { escapeHtml } from '@/lib/htmlEscape';
import { KY_MONTHS } from '@/lib/kyDateFormat';
import { logError } from '@/lib/log';
import { listPushTokens, removeInvalidPushToken } from '@/lib/pushTokens';
import { readSectionRows } from '@/lib/sections/businessSections';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient } from '@/lib/supabaseTypes';
import { suppliesEnabled } from '@/lib/supplies/suppliesConfig';

export type SupplyOutboxRow = {
    id: string;
    biz_id: string;
    branch_id: string;
    round_id: string | null;
    event: SupplyPushEvent;
    payload: Record<string, unknown> | null;
    recipient_user_ids: string[];
    sent_user_ids: string[];
    lease_token: string;
    attempts: number;
};

export type SupplyOutboxOutcome = 'sent' | 'skipped' | 'retry' | 'failed';

export type SupplyNotificationWorkerResult = {
    claimed: number;
    sent: number;
    skipped: number;
    retried: number;
    failed: number;
    /** Rows that came due in the quiet hours and were put back to 09:00 local. */
    deferred: number;
    errors: number;
    /** Reminder rows queued by this run (cron only). */
    remindersQueued?: number;
    /** SUPPLIES_ENABLED is off, or the outbox functions are not in this database yet: nothing was claimed. */
    unavailable?: boolean;
};

type Client = Pick<SupabaseClient, 'from' | 'rpc'>;
type FetchImpl = typeof fetch;

const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883', '42P01']);
const SCOPE = 'SupplyNotificationOutbox';
const PUSH_BODY_MAX = 240;
/** items_out names listed in one message; the rest is «и ещё N». */
const NAMES_SHOWN = 5;

// ---------------------------------------------------------------- texts

type PluralForm = 'one' | 'few' | 'many';

/** The plural form of n: Russian one/few/many, English one/many; Kyrgyz nouns do not change after a number. */
export function supplyPluralForm(locale: NotificationLocale, n: number): PluralForm {
    if (locale === 'en') return n === 1 ? 'one' : 'many';
    if (locale === 'ky') return 'many';
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return 'one';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few';
    return 'many';
}

function counted(locale: NotificationLocale, base: 'items' | 'out', n: number): string {
    const key = `server.notifications.supplies.${base}.${supplyPluralForm(locale, n)}` as NotificationTextKey;
    return notificationText(locale, key, { count: n });
}

/** «12 декабря» / «12-декабрь» / «12 December». */
export function formatSupplyDate(day: string, locale: NotificationLocale): string {
    const date = new Date(`${day}T12:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(date.getTime())) return day;
    if (locale === 'ky') return `${date.getUTCDate()}-${KY_MONTHS[date.getUTCMonth()]}`;
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date);
}

/** «Шампунь, Лак и ещё 3» (at most NAMES_SHOWN names). */
export function itemsOutText(names: string[], locale: NotificationLocale): string {
    const shown = names.slice(0, NAMES_SHOWN).join(', ');
    const more = names.length - NAMES_SHOWN;
    if (more <= 0) return notificationText(locale, 'server.notifications.supplies.itemsOutBody', { names: shown });
    return notificationText(locale, 'server.notifications.supplies.itemsOutMore', { names: shown, count: more });
}

/** «Завтра закупка: Центр» — «12 пунктов, 3 закончились.» */
export function managersReminderText(counts: { pending: number; out: number }, locale: NotificationLocale): string {
    if (counts.pending === 0) return notificationText(locale, 'server.notifications.supplies.remindManagersEmpty');
    const items = counted(locale, 'items', counts.pending);
    if (counts.out === 0) return notificationText(locale, 'server.notifications.supplies.remindManagersBodyNoOut', { items });
    return notificationText(locale, 'server.notifications.supplies.remindManagersBody', { items, out: counted(locale, 'out', counts.out) });
}

// ---------------------------------------------------------------- send-time state

type Recipient = { userId: string; locale: NotificationLocale; telegramId: string | null };

type OutItem = { id: string; name: string; actor: string | null };

/** What the row's message is built from, read when it is sent. */
type SendState = {
    branchName: string;
    plannedDate: string | null;
    /** items_out: the listed items still pending and «Закончилось», in the order they were marked. */
    outItems: OutItem[];
    /** reminder_managers: the round's pending items and how many of them are «Закончилось». */
    counts: { pending: number; out: number };
    /** reminder_staff: user id -> the recipient's own active card. */
    cards: Map<string, string>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function rows(data: unknown): Array<Record<string, unknown>> {
    return Array.isArray(data) ? data.filter(isRecord) : [];
}

async function readOne(query: PromiseLike<{ data: unknown; error: unknown }>, what: string): Promise<Record<string, unknown> | null> {
    const { data, error } = await query;
    if (error) throw new Error(`${what}_read_failed`);
    return isRecord(data) ? data : null;
}

/** The listed {item_id, actor} entries of an items_out payload (the latest actor of an item wins). */
function listedItems(row: SupplyOutboxRow): Map<string, string | null> {
    const listed = new Map<string, string | null>();
    const entries = Array.isArray(row.payload?.items) ? row.payload.items : [];
    for (const entry of entries) {
        if (!isRecord(entry) || typeof entry.item_id !== 'string') continue;
        listed.delete(entry.item_id);
        listed.set(entry.item_id, typeof entry.actor === 'string' ? entry.actor : null);
    }
    return listed;
}

/** The state of the row at send time, or the reason it is skipped. */
async function readSendState(admin: Client, row: SupplyOutboxRow, recipients: string[]): Promise<SendState | { skip: string }> {
    const branch = await readOne(admin.from('branches').select('name,is_active').eq('id', row.branch_id).eq('biz_id', row.biz_id).maybeSingle(), 'branch');
    if (!branch || branch.is_active !== true) return { skip: 'branch_inactive' };
    // «Закупки» switched off after the row was queued: it is dropped, not sent when the section is back.
    const sections = await readSectionRows(admin as unknown as DbClient, row.biz_id);
    if (sections?.some((item) => item.section === 'supplies' && item.is_on === false)) return { skip: 'section_off' };
    const settings = await readOne(admin.from('supply_settings').select('staff_can_add,notify_out,notify_reminders').eq('biz_id', row.biz_id).maybeSingle(), 'settings');
    const staffCanAdd = settings?.staff_can_add !== false;
    const state: SendState = {
        branchName: typeof branch.name === 'string' ? branch.name : '', plannedDate: null, outItems: [], counts: { pending: 0, out: 0 }, cards: new Map(),
    };

    if (row.event === 'items_out') {
        if (settings?.notify_out === false) return { skip: 'notify_out_off' };
        const listed = listedItems(row);
        if (!listed.size) return { skip: 'nothing_out' };
        const { data, error } = await admin.from('supply_items').select('id,name,status,urgency')
            .eq('biz_id', row.biz_id).eq('branch_id', row.branch_id).in('id', [...listed.keys()]);
        if (error) throw new Error('items_read_failed');
        const byId = new Map(rows(data).map((item) => [String(item.id), item]));
        for (const [itemId, actor] of listed) {
            const item = byId.get(itemId);
            if (item && item.status === 'pending' && item.urgency === 'out' && typeof item.name === 'string') {
                state.outItems.push({ id: itemId, name: item.name, actor });
            }
        }
        return state.outItems.length ? state : { skip: 'nothing_out' };
    }

    // Reminders and overdue (I5): the round still current, the same planned date, reminders on.
    if (settings?.notify_reminders === false) return { skip: 'reminders_off' };
    if (row.event === 'reminder_staff' && !staffCanAdd) return { skip: 'staff_add_off' };
    const plannedDate = typeof row.payload?.planned_date === 'string' ? row.payload.planned_date : null;
    if (!row.round_id || !plannedDate) return { skip: 'no_round' };
    const round = await readOne(admin.from('supply_rounds').select('status,planned_date').eq('id', row.round_id).eq('biz_id', row.biz_id).maybeSingle(), 'round');
    if (!round || round.status === 'done' || round.planned_date !== plannedDate) return { skip: 'round_changed' };
    state.plannedDate = plannedDate;
    if (row.event === 'reminder_managers') {
        const { data, error } = await admin.from('supply_items').select('urgency').eq('round_id', row.round_id).eq('status', 'pending');
        if (error) throw new Error('items_read_failed');
        const pending = rows(data);
        state.counts = { pending: pending.length, out: pending.filter((item) => item.urgency === 'out').length };
    }
    if (row.event === 'reminder_staff') {
        const { data, error } = await admin.from('staff').select('id,user_id,is_active').eq('biz_id', row.biz_id).in('user_id', recipients);
        if (error) throw new Error('staff_read_failed');
        const cards = rows(data).filter((card) => card.is_active === true && typeof card.user_id === 'string')
            .sort((a, b) => String(a.id).localeCompare(String(b.id)));
        for (const card of cards) if (!state.cards.has(String(card.user_id))) state.cards.set(String(card.user_id), String(card.id));
    }
    return state;
}

async function readRecipients(admin: Client, ids: string[]): Promise<Map<string, Recipient>> {
    const { data, error } = await admin.from('profiles')
        .select('id,preferred_locale,notify_telegram,telegram_id,telegram_verified').in('id', ids);
    if (error) throw new Error('profiles_read_failed');
    const result = new Map<string, Recipient>();
    for (const id of ids) result.set(id, { userId: id, locale: notificationLocale(null), telegramId: null });
    for (const row of rows(data)) {
        const id = String(row.id);
        const telegram = row.notify_telegram === true && row.telegram_verified === true && row.telegram_id != null ? String(row.telegram_id) : null;
        result.set(id, { userId: id, locale: notificationLocale(row.preferred_locale), telegramId: telegram });
    }
    return result;
}

type Message = { title: string; body: string; data: SupplyPushData };

/** What one recipient gets; null = nothing for them (only own items out, no card for a master reminder). */
export function buildSupplyMessage(row: SupplyOutboxRow, recipient: Recipient, state: SendState): Message | null {
    const locale = recipient.locale;
    const branch = state.branchName;
    const data: SupplyPushData = { type: 'supplies', event: row.event, bizId: row.biz_id, branchId: row.branch_id };
    switch (row.event) {
        case 'items_out': {
            const names = state.outItems.filter((item) => item.actor !== recipient.userId).map((item) => item.name);
            if (!names.length) return null;
            return { title: notificationText(locale, 'server.notifications.supplies.itemsOutTitle', { branch }), body: itemsOutText(names, locale), data };
        }
        case 'reminder_staff': {
            const staffId = state.cards.get(recipient.userId);
            if (!staffId) return null;
            return {
                title: notificationText(locale, 'server.notifications.supplies.remindStaffTitle'),
                body: notificationText(locale, 'server.notifications.supplies.remindStaffBody', { branch }),
                data: { ...data, staffId },
            };
        }
        case 'reminder_managers':
            return {
                title: notificationText(locale, 'server.notifications.supplies.remindManagersTitle', { branch }),
                body: managersReminderText(state.counts, locale),
                data,
            };
        case 'overdue':
            return {
                title: notificationText(locale, 'server.notifications.supplies.overdueTitle'),
                body: notificationText(locale, 'server.notifications.supplies.overdueBody', {
                    branch, date: formatSupplyDate(state.plannedDate ?? '', locale),
                }),
                data,
            };
        default:
            return null;
    }
}

// ---------------------------------------------------------------- delivery

type ChannelResult = 'delivered' | 'retry' | 'failed';

async function sendChannels(admin: Client, row: SupplyOutboxRow, recipient: Recipient, tokens: string[], message: Message, fetchImpl: FetchImpl): Promise<ChannelResult[]> {
    const body = message.body.length > PUSH_BODY_MAX ? `${message.body.slice(0, PUSH_BODY_MAX - 1).trimEnd()}…` : message.body;
    const sends: Array<Promise<string>> = tokens.map((token) => sendOutboxDelivery(`supply-${row.id}`, {
        delivery_key: `push:${token}`,
        channel: 'push',
        payload: { to: token, title: message.title, body, data: message.data, sound: 'default', priority: 'high', channelId: 'default' },
        status: 'pending', sent_at: null, first_attempt_at: null, last_error_code: null,
    }, fetchImpl, { removePushToken: (gone) => removeInvalidPushToken(admin as unknown as DbClient, gone) }));
    if (recipient.telegramId) {
        sends.push(sendOutboxDelivery(`supply-${row.id}`, {
            delivery_key: `telegram:${recipient.userId}`,
            channel: 'telegram',
            payload: {
                chat_id: recipient.telegramId, text: `<b>${escapeHtml(message.title)}</b>\n${escapeHtml(message.body)}`,
                parse_mode: 'HTML', disable_web_page_preview: true,
            },
            status: 'pending', sent_at: null, first_attempt_at: null, last_error_code: null,
        }, fetchImpl));
    }
    const settled = await Promise.allSettled(sends);
    return settled.map((result) => {
        if (result.status === 'fulfilled') return 'delivered';
        const error = result.reason;
        // An unknown provider outcome may have reached the phone: never sent twice.
        if (error instanceof ProviderDeliveryError) return error.outcome === 'retry' ? 'retry' : error.outcome === 'ambiguous' ? 'delivered' : 'failed';
        return 'retry';
    });
}

/**
 * Sends one claimed row. Never throws: a read failure or a provider that is down is a retry; a row no longer
 * valid is skipped; a recipient with no channel or nothing to read counts as done; a row nobody could get for
 * good is failed.
 */
export async function deliverSupplyNotification(
    admin: Client, row: SupplyOutboxRow, fetchImpl: FetchImpl = fetch,
): Promise<{ outcome: SupplyOutboxOutcome; sentUserIds: string[]; error?: string }> {
    const sentUserIds: string[] = [];
    try {
        const pending = [...new Set(row.recipient_user_ids)].filter((id) => !row.sent_user_ids.includes(id));
        if (!pending.length) return { outcome: 'sent', sentUserIds };
        const state = await readSendState(admin, row, pending);
        if ('skip' in state) return { outcome: 'skipped', sentUserIds, error: state.skip };
        const recipients = await readRecipients(admin, pending);
        const tokens = await listPushTokens(admin as unknown as DbClient, pending);
        let retry = false;
        let delivered = 0;
        let refused = 0;
        for (const userId of pending) {
            const recipient = recipients.get(userId) as Recipient;
            const message = buildSupplyMessage(row, recipient, state);
            const own = [...new Set(tokens.filter((token) => token.user_id === userId).map((token) => token.token))];
            if (!message || (!own.length && !recipient.telegramId)) {
                sentUserIds.push(userId);
                continue;
            }
            const results = await sendChannels(admin, row, recipient, own, message, fetchImpl);
            if (results.includes('delivered')) {
                delivered += 1;
                sentUserIds.push(userId);
            } else if (results.includes('retry')) retry = true;
            else {
                refused += 1;
                sentUserIds.push(userId);
            }
        }
        if (retry) return { outcome: 'retry', sentUserIds, error: 'provider_unavailable' };
        if (delivered === 0 && refused > 0 && row.sent_user_ids.length === 0) return { outcome: 'failed', sentUserIds, error: 'provider_refused' };
        if (delivered === 0 && row.sent_user_ids.length === 0) return { outcome: 'skipped', sentUserIds, error: 'no_channel' };
        return { outcome: 'sent', sentUserIds };
    } catch (error) {
        return { outcome: 'retry', sentUserIds, error: error instanceof Error ? error.message.slice(0, 100) : 'delivery_failed' };
    }
}

async function readBusinessZone(admin: Client, bizId: string): Promise<string | null> {
    const data = await readOne(admin.from('businesses').select('tz').eq('id', bizId).maybeSingle(), 'business');
    if (!data) return null;
    return resolveBusinessTimeZone(typeof data.tz === 'string' ? data.tz : null);
}

/** Puts a claimed row back to pending until 09:00 local; the claim's attempt is not counted. */
async function deferRow(admin: Client, row: SupplyOutboxRow, until: Date): Promise<boolean> {
    const { error } = await admin.from('supply_notification_outbox').update({
        status: 'pending', next_attempt_at: until.toISOString(), lease_token: null, lease_expires_at: null,
        attempts: Math.max(0, row.attempts - 1), updated_at: new Date().toISOString(),
    }).eq('id', row.id).eq('lease_token', row.lease_token).eq('status', 'processing');
    return !error;
}

/** Queues the due reminders and overdue notices (the cron). Never throws. */
export async function enqueueSupplyReminders(admin: Client): Promise<{ queued: number; unavailable?: boolean; error?: boolean }> {
    if (!suppliesEnabled()) return { queued: 0, unavailable: true };
    const { data, error } = await admin.rpc('enqueue_supply_reminders', { p_limit: 500 });
    if (error) {
        const code = (error as { code?: string }).code ?? '';
        if (MISSING_FUNCTION_CODES.has(code)) return { queued: 0, unavailable: true };
        logError(SCOPE, 'Supply reminders could not be queued', { sqlState: code || null });
        return { queued: 0, error: true };
    }
    return { queued: Number(data) || 0 };
}

/** Claims due rows and sends them. Never throws; does nothing while SUPPLIES_ENABLED is off. */
export async function runSupplyNotificationWorker(params: {
    admin?: Client; limit?: number; fetchImpl?: FetchImpl; now?: () => Date;
} = {}): Promise<SupplyNotificationWorkerResult> {
    const result: SupplyNotificationWorkerResult = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, deferred: 0, errors: 0 };
    if (!suppliesEnabled()) return { ...result, unavailable: true };
    const now = params.now ?? (() => new Date());
    let admin: Client;
    try { admin = params.admin ?? getServiceClient({ timeoutMs: 5000 }); }
    catch (error) {
        logError(SCOPE, 'Service client unavailable', error);
        return { ...result, errors: 1 };
    }
    const { data, error } = await admin.rpc('claim_supply_notifications', { p_limit: params.limit ?? 20, p_lease_seconds: 90, p_id: null });
    if (error) {
        const code = (error as { code?: string }).code ?? '';
        if (MISSING_FUNCTION_CODES.has(code)) return { ...result, unavailable: true };
        logError(SCOPE, 'Claim failed', { sqlState: code || null });
        return { ...result, errors: 1 };
    }
    const claimed = (Array.isArray(data) ? data : []) as SupplyOutboxRow[];
    result.claimed = claimed.length;
    const zones = new Map<string, string | null>();
    for (const row of claimed) {
        let zone: string | null;
        try {
            if (!zones.has(row.biz_id)) zones.set(row.biz_id, await readBusinessZone(admin, row.biz_id));
            zone = zones.get(row.biz_id) ?? null;
        } catch {
            zone = resolveBusinessTimeZone(null);
        }
        if (zone && isQuietHour(now(), zone)) {
            if (await deferRow(admin, row, nextQuietEnd(now(), zone))) result.deferred += 1;
            else {
                result.errors += 1;
                logError(SCOPE, 'Quiet-hours deferral failed', { outboxId: row.id });
            }
            continue;
        }
        const delivery = zone
            ? await deliverSupplyNotification(admin, row, params.fetchImpl)
            : { outcome: 'skipped' as const, sentUserIds: [], error: 'business_gone' };
        const { data: status, error: finishError } = await admin.rpc('finish_supply_notification', {
            p_id: row.id, p_lease_token: row.lease_token, p_outcome: delivery.outcome,
            p_error: delivery.error ?? null, p_sent_user_ids: delivery.sentUserIds,
        });
        if (finishError) {
            result.errors += 1;
            logError(SCOPE, 'Finish failed', { outboxId: row.id, sqlState: (finishError as { code?: string }).code ?? null });
            continue;
        }
        const final = String(status ?? delivery.outcome);
        if (final === 'sent') result.sent += 1;
        else if (final === 'skipped') result.skipped += 1;
        else if (final === 'failed') {
            result.failed += 1;
            // A notification that will never go out is a Sentry issue; the row keeps the cause.
            logError(SCOPE, 'Supply notification failed for good', { outboxId: row.id, event: row.event, cause: delivery.error });
        } else result.retried += 1;
    }
    return result;
}

/**
 * After a committed supplies write: send what is due once the response went out (Next `after`). Whatever fails
 * here the booking-notifications cron sends later. Outside a request scope the send runs detached.
 */
export function scheduleSupplyNotifications(): void {
    if (!suppliesEnabled()) return;
    const send = async () => {
        try {
            await runSupplyNotificationWorker({ limit: 10 });
        } catch (error) {
            logError(SCOPE, 'Immediate supply notifications failed; the cron retries them', error);
        }
    };
    try {
        after(send);
    } catch {
        void send();
    }
}
