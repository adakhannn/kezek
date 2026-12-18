/**
 * Day-off notifications through day_off_notification_outbox (20261224090000/090100, day-off CONTRACT §5).
 *
 * The day-off commands enqueue rows in their own transaction (recipients computed in SQL, dedupe key
 * unique, night rows already wait until 09:00 local). The website sends them right after a command
 * (scheduleDayOffNotifications) and the booking-notifications cron retries whatever is still due
 * (runDayOffNotificationWorker), after it queued the Sunday summaries. Channels: Expo push (push_tokens)
 * and Telegram when linked, verified and enabled; no e-mail, no WhatsApp. Each recipient gets the text
 * once (sent_user_ids), in their own profiles.preferred_locale. A row that comes due inside the quiet
 * hours (local [22:00, 09:00), e.g. a retry) is put back to 09:00 local without sending.
 *
 * The same outbox carries the schedule notices of step 9 (20261231360000; push { type: 'schedule', event, bizId, staffId? }):
 * time_off_requested to the owner, time_off_request_approved / _declined and schedule_changed to the master. Their payload has
 * from / to (to null = «с {date}»), staffId and, for an answer, the owner's note.
 */
import type { DayOffPushData, DayOffPushEvent, DayOffTeamBoard } from '@shared-client/dayOff';
import type { SchedulePushData, SchedulePushEvent } from '@shared-client/timeOffRequests';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import type { SupabaseClient } from '@supabase/supabase-js';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { after } from 'next/server';

import { notificationLocale, notificationText, type NotificationLocale, type NotificationTextKey } from './notificationText';
import { sendOutboxDelivery } from './outboxTransport';
import { ProviderDeliveryError } from './outboxTypes';

import { mapTeamBoard } from '@/lib/dayOff/dayOffMappers';
import { escapeHtml } from '@/lib/htmlEscape';
import { KY_MONTHS, KY_WEEKDAYS } from '@/lib/kyDateFormat';
import { logError } from '@/lib/log';
import { listPushTokens, removeInvalidPushToken } from '@/lib/pushTokens';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient } from '@/lib/supabaseTypes';

export type DayOffOutboxRow = {
    id: string;
    biz_id: string;
    claim_id: string | null;
    event: DayOffPushEvent | SchedulePushEvent;
    payload: Record<string, unknown> | null;
    recipient_user_ids: string[];
    sent_user_ids: string[];
    lease_token: string;
    attempts: number;
};

export type DayOffOutboxOutcome = 'sent' | 'skipped' | 'retry' | 'failed';

export type DayOffNotificationWorkerResult = {
    claimed: number;
    sent: number;
    skipped: number;
    retried: number;
    failed: number;
    /** Rows that came due in the quiet hours and were put back to 09:00 local. */
    deferred: number;
    errors: number;
    /** Weekly summary rows queued by this run (cron only). */
    summariesQueued?: number;
    /** The outbox functions are not in this database yet (migration not applied): nothing was claimed. */
    unavailable?: boolean;
};

type Client = Pick<SupabaseClient, 'from' | 'rpc'>;
type FetchImpl = typeof fetch;

const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883', '42P01']);
const SCOPE = 'DayOffNotificationOutbox';
/** Longest push text on a lock screen; the full summary is in the app. */
const PUSH_BODY_MAX = 240;
const QUIET_FROM = 22;
const QUIET_UNTIL = 9;

const TEXT_KEYS: Record<Exclude<DayOffPushEvent, 'weekly_summary'>, { title: NotificationTextKey; body: NotificationTextKey }> = {
    day_freed: { title: 'server.notifications.dayOff.freedTitle', body: 'server.notifications.dayOff.freedBody' },
    assigned_by_manager: { title: 'server.notifications.dayOff.assignedTitle', body: 'server.notifications.dayOff.assignedBody' },
    released_by_manager: { title: 'server.notifications.dayOff.releasedTitle', body: 'server.notifications.dayOff.releasedBody' },
    frozen_week_changed: { title: 'server.notifications.dayOff.frozenTitle', body: 'server.notifications.dayOff.frozenBody' },
};

const SCHEDULE_TEXT_KEYS: Record<SchedulePushEvent, { title: NotificationTextKey; body: NotificationTextKey }> = {
    time_off_requested: { title: 'server.notifications.schedule.requestedTitle', body: 'server.notifications.schedule.requestedBody' },
    time_off_request_approved: { title: 'server.notifications.schedule.approvedTitle', body: 'server.notifications.schedule.approvedBody' },
    time_off_request_declined: { title: 'server.notifications.schedule.declinedTitle', body: 'server.notifications.schedule.declinedBody' },
    schedule_changed: { title: 'server.notifications.schedule.changedTitle', body: 'server.notifications.schedule.changedBody' },
};

function isScheduleEvent(event: string): event is SchedulePushEvent {
    return event in SCHEDULE_TEXT_KEYS;
}

// ---------------------------------------------------------------- texts

function calendarDate(day: string): Date {
    return new Date(`${day}T12:00:00Z`);
}

/** «чт, 18 декабря» / «18-декабрь, бейшемби» / «Thu 18 December». */
export function formatDayOffDate(day: string, locale: NotificationLocale): string {
    const date = calendarDate(day);
    if (Number.isNaN(date.getTime())) return day;
    if (locale === 'ky') {
        return `${date.getUTCDate()}-${KY_MONTHS[date.getUTCMonth()]}, ${KY_WEEKDAYS[(date.getUTCDay() + 6) % 7]}`;
    }
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'ru-RU', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date);
}

function dayMonth(day: string, locale: NotificationLocale): string {
    const date = calendarDate(day);
    if (locale === 'ky') return `${date.getUTCDate()}-${KY_MONTHS[date.getUTCMonth()]}`;
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date);
}

/** «20 декабря», «20–25 декабря», «29 декабря – 4 января», «с 20 декабря» (to null: from that day on). */
export function formatScheduleRange(from: string, to: string | null, locale: NotificationLocale): string {
    if (!to) return notificationText(locale, 'server.notifications.schedule.rangeFrom', { date: dayMonth(from, locale) });
    if (from === to) return dayMonth(from, locale);
    const start = calendarDate(from);
    if (start.getUTCFullYear() === calendarDate(to).getUTCFullYear() && start.getUTCMonth() === calendarDate(to).getUTCMonth()) {
        return `${start.getUTCDate()}–${dayMonth(to, locale)}`;
    }
    return `${dayMonth(from, locale)} – ${dayMonth(to, locale)}`;
}

/** «15–21 декабря», «29 декабря – 4 января» (the week Monday..Sunday). */
export function formatWeekRange(weekStart: string, locale: NotificationLocale): string {
    const start = calendarDate(weekStart);
    const endDay = new Date(start.getTime() + 6 * 86_400_000).toISOString().slice(0, 10);
    if (start.getUTCMonth() === calendarDate(endDay).getUTCMonth()) return `${start.getUTCDate()}–${dayMonth(endDay, locale)}`;
    return `${dayMonth(weekStart, locale)} – ${dayMonth(endDay, locale)}`;
}

function weekdayName(day: string, locale: NotificationLocale): string {
    const date = calendarDate(day);
    if (locale === 'ky') return KY_WEEKDAYS[(date.getUTCDay() + 6) % 7];
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'ru-RU', { weekday: 'short', timeZone: 'UTC' }).format(date);
}

function capitalize(text: string): string {
    return text ? text[0].toLocaleUpperCase() + text.slice(1) : text;
}

/** The Sunday summary of the next week from the manager board (SPEC v3 §2.6). Exported for tests. */
export function renderWeeklySummary(board: DayOffTeamBoard, locale: NotificationLocale): { title: string; body: string } {
    const nobody = notificationText(locale, 'server.notifications.dayOff.summaryNobody');
    const seen = new Set<string>();
    const picks: Array<{ date: string; name: string }> = [];
    for (const group of board.groups) {
        for (const day of group.days) {
            for (const occupant of day.occupants) {
                if (occupant.kind !== 'picked' && occupant.kind !== 'assigned') continue;
                const key = `${day.date}:${occupant.staffId}`;
                if (seen.has(key)) continue;
                seen.add(key);
                picks.push({ date: day.date, name: occupant.name });
            }
        }
    }
    picks.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    const list = picks.length ? picks.map((pick) => `${weekdayName(pick.date, locale)} — ${pick.name}`).join(', ') : capitalize(nobody);
    const pending = board.staff
        .filter((member) => member.mode === 'pick' && member.quotaPerWeek > 0 && member.used < member.quotaPerWeek)
        .map((member) => member.name);
    return {
        title: notificationText(locale, 'server.notifications.dayOff.summaryTitle', { range: formatWeekRange(board.weekStart, locale) }),
        body: notificationText(locale, 'server.notifications.dayOff.summaryBody', {
            list, pending: pending.length ? pending.join(', ') : nobody, conflicts: board.conflicts.length,
        }),
    };
}

// ---------------------------------------------------------------- quiet hours

/** Local [22:00, 09:00) in the business time zone. */
export function isQuietHour(now: Date, timeZone: string): boolean {
    const hour = Number(formatInTimeZone(now, timeZone, 'H'));
    return hour >= QUIET_FROM || hour < QUIET_UNTIL;
}

/** The next 09:00 local after `now` (today's when before 09:00, else tomorrow's). */
export function nextQuietEnd(now: Date, timeZone: string): Date {
    const today = formatInTimeZone(now, timeZone, 'yyyy-MM-dd');
    const todayNine = fromZonedTime(`${today}T09:00:00`, timeZone);
    if (todayNine.getTime() > now.getTime()) return todayNine;
    const tomorrow = new Date(calendarDate(today).getTime() + 86_400_000).toISOString().slice(0, 10);
    return fromZonedTime(`${tomorrow}T09:00:00`, timeZone);
}

// ---------------------------------------------------------------- delivery

type Recipient = { userId: string; locale: NotificationLocale; telegramId: string | null };

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function payloadString(row: DayOffOutboxRow, key: string): string | null {
    const value = row.payload?.[key];
    return typeof value === 'string' && value ? value : null;
}

async function readRecipients(admin: Client, ids: string[]): Promise<Map<string, Recipient>> {
    const { data, error } = await admin.from('profiles')
        .select('id,preferred_locale,notify_telegram,telegram_id,telegram_verified').in('id', ids);
    if (error) throw new Error('profiles_read_failed');
    const result = new Map<string, Recipient>();
    for (const id of ids) result.set(id, { userId: id, locale: notificationLocale(null), telegramId: null });
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
        const id = String(row.id);
        const telegram = row.notify_telegram === true && row.telegram_verified === true && row.telegram_id != null ? String(row.telegram_id) : null;
        result.set(id, { userId: id, locale: notificationLocale(row.preferred_locale), telegramId: telegram });
    }
    return result;
}

/** user id -> the recipient's own active staff card in the business (master events). */
async function readOwnCards(admin: Client, bizId: string, ids: string[]): Promise<Map<string, string>> {
    const { data, error } = await admin.from('staff').select('id,user_id,is_active').eq('biz_id', bizId).in('user_id', ids);
    if (error) throw new Error('staff_read_failed');
    const cards = new Map<string, string>();
    const rows = ((data ?? []) as Array<{ id: string; user_id: string | null; is_active: boolean | null }>)
        .sort((a, b) => Number(b.is_active === true) - Number(a.is_active === true) || a.id.localeCompare(b.id));
    for (const row of rows) if (row.user_id && !cards.has(row.user_id)) cards.set(row.user_id, row.id);
    return cards;
}

async function readSubject(admin: Client, bizId: string, staffId: string | null): Promise<{ name: string; userId: string | null } | null> {
    if (!staffId) return null;
    const { data, error } = await admin.from('staff').select('full_name,user_id').eq('id', staffId).eq('biz_id', bizId).maybeSingle();
    if (error) throw new Error('staff_read_failed');
    if (!isRecord(data)) return null;
    return { name: typeof data.full_name === 'string' ? data.full_name : '', userId: typeof data.user_id === 'string' ? data.user_id : null };
}

async function readBusinessZone(admin: Client, bizId: string): Promise<string | null> {
    const { data, error } = await admin.from('businesses').select('tz').eq('id', bizId).maybeSingle();
    if (error) throw new Error('business_read_failed');
    if (!isRecord(data)) return null;
    return resolveBusinessTimeZone(typeof data.tz === 'string' ? data.tz : null);
}

/** The board of the summary's week, read with the first recipient who may still manage the business. */
async function readSummaryBoard(admin: Client, row: DayOffOutboxRow, actors: string[]): Promise<DayOffTeamBoard | null> {
    const weekStart = payloadString(row, 'weekStart');
    if (!weekStart) return null;
    for (const actor of actors) {
        const { data, error } = await admin.rpc('day_off_team_board', { p_actor: actor, p_biz: row.biz_id, p_week_start: weekStart });
        if (!error) return mapTeamBoard(data);
        if (error.message !== 'DAY_OFF_FORBIDDEN') throw new Error('board_read_failed');
    }
    return null;
}

type Message = { title: string; body: string; data: DayOffPushData | SchedulePushData };

/** A schedule notice (step 9): the owner gets the request (opens «График»), the master the answer or the change (his schedule). */
function buildScheduleMessage(row: DayOffOutboxRow, event: SchedulePushEvent, recipient: Recipient, subject: { name: string } | null): Message | null {
    const from = payloadString(row, 'from');
    if (!from) return null;
    const keys = SCHEDULE_TEXT_KEYS[event];
    const range = formatScheduleRange(from, payloadString(row, 'to'), recipient.locale);
    let body = notificationText(recipient.locale, keys.body, { range, name: subject?.name ?? '' });
    const note = payloadString(row, 'note');
    if (note && (event === 'time_off_request_approved' || event === 'time_off_request_declined')) {
        body = `${body} ${notificationText(recipient.locale, 'server.notifications.schedule.note', { note })}`;
    }
    const requestId = payloadString(row, 'requestId') ?? undefined;
    const staffId = payloadString(row, 'staffId') ?? undefined;
    const data: SchedulePushData = event === 'time_off_requested'
        ? { type: 'schedule', event, bizId: row.biz_id, ...(requestId ? { requestId } : {}) }
        : { type: 'schedule', event, bizId: row.biz_id, ...(staffId ? { staffId } : {}), ...(requestId ? { requestId } : {}) };
    return { title: notificationText(recipient.locale, keys.title), body, data };
}

/** What one recipient gets; null = nothing to send to them (e.g. no longer a master of the business). */
function buildMessage(
    row: DayOffOutboxRow, recipient: Recipient, context: { subject: { name: string; userId: string | null } | null; ownCard: string | null; board: DayOffTeamBoard | null },
): Message | null {
    if (isScheduleEvent(row.event)) return buildScheduleMessage(row, row.event, recipient, context.subject);
    const day = payloadString(row, 'day');
    if (row.event === 'weekly_summary') {
        if (!context.board) return null;
        return { ...renderWeeklySummary(context.board, recipient.locale), data: { type: 'day_off', event: row.event, bizId: row.biz_id } };
    }
    if (!day) return null;
    const keys = TEXT_KEYS[row.event];
    const values = { date: formatDayOffDate(day, recipient.locale), name: context.subject?.name ?? '' };
    const message = { title: notificationText(recipient.locale, keys.title), body: notificationText(recipient.locale, keys.body, values) };
    // frozen_week_changed: the master gets his own card (StaffDaysOff), managers the business (ManageDaysOff).
    const asMaster = row.event !== 'frozen_week_changed' || (context.subject?.userId != null && context.subject.userId === recipient.userId);
    if (!asMaster) return { ...message, data: { type: 'day_off', event: row.event, bizId: row.biz_id, day } };
    const staffId = row.event === 'day_freed' ? context.ownCard : payloadString(row, 'staffId');
    if (!staffId) return null;
    return { ...message, data: { type: 'day_off', event: row.event, bizId: row.biz_id, staffId, day } };
}

type ChannelResult = 'delivered' | 'retry' | 'failed';

async function sendChannels(admin: Client, row: DayOffOutboxRow, recipient: Recipient, tokens: string[], message: Message, fetchImpl: FetchImpl): Promise<ChannelResult[]> {
    const body = message.body.length > PUSH_BODY_MAX ? `${message.body.slice(0, PUSH_BODY_MAX - 1).trimEnd()}…` : message.body;
    const sends: Array<Promise<string>> = tokens.map((token) => sendOutboxDelivery(`day-off-${row.id}`, {
        delivery_key: `push:${token}`,
        channel: 'push',
        payload: { to: token, title: message.title, body, data: message.data, sound: 'default', priority: 'high', channelId: 'default' },
        status: 'pending', sent_at: null, first_attempt_at: null, last_error_code: null,
    }, fetchImpl, { removePushToken: (gone) => removeInvalidPushToken(admin as unknown as DbClient, gone) }));
    if (recipient.telegramId) {
        sends.push(sendOutboxDelivery(`day-off-${row.id}`, {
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
 * Sends one claimed row. Never throws: a read failure or a provider that is down is a retry; a recipient
 * with no channel (no app install, no Telegram) or no message counts as done; a row nobody could get for
 * good is failed.
 */
export async function deliverDayOffNotification(
    admin: Client, row: DayOffOutboxRow, fetchImpl: FetchImpl = fetch,
): Promise<{ outcome: DayOffOutboxOutcome; sentUserIds: string[]; error?: string }> {
    const sentUserIds: string[] = [];
    try {
        const pending = [...new Set(row.recipient_user_ids)].filter((id) => !row.sent_user_ids.includes(id));
        if (!pending.length) return { outcome: 'sent', sentUserIds };
        const subject = await readSubject(admin, row.biz_id, payloadString(row, 'staffId'));
        const cards = row.event === 'day_freed' ? await readOwnCards(admin, row.biz_id, pending) : new Map<string, string>();
        const board = row.event === 'weekly_summary' ? await readSummaryBoard(admin, row, pending) : null;
        if (row.event === 'weekly_summary' && !board) return { outcome: 'skipped', sentUserIds, error: 'no_board' };
        const recipients = await readRecipients(admin, pending);
        const tokens = await listPushTokens(admin as unknown as DbClient, pending);
        let retry = false;
        let delivered = 0;
        let refused = 0;
        for (const userId of pending) {
            const recipient = recipients.get(userId) as Recipient;
            const message = buildMessage(row, recipient, { subject, ownCard: cards.get(userId) ?? null, board });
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

/** Puts a claimed row back to pending until 09:00 local; the claim's attempt is not counted. */
async function deferRow(admin: Client, row: DayOffOutboxRow, until: Date): Promise<boolean> {
    const { error } = await admin.from('day_off_notification_outbox').update({
        status: 'pending', next_attempt_at: until.toISOString(), lease_token: null, lease_expires_at: null,
        attempts: Math.max(0, row.attempts - 1), updated_at: new Date().toISOString(),
    }).eq('id', row.id).eq('lease_token', row.lease_token).eq('status', 'processing');
    return !error;
}

/** Queues the Sunday summaries (Sunday 20:00-24:00 local, once per business and week). Never throws. */
export async function enqueueDayOffWeeklySummaries(admin: Client): Promise<{ queued: number; unavailable?: boolean; error?: boolean }> {
    const { data, error } = await admin.rpc('enqueue_day_off_weekly_summaries', { p_limit: 200 });
    if (error) {
        const code = (error as { code?: string }).code ?? '';
        if (MISSING_FUNCTION_CODES.has(code)) return { queued: 0, unavailable: true };
        logError(SCOPE, 'Weekly summaries could not be queued', { sqlState: code || null });
        return { queued: 0, error: true };
    }
    return { queued: Number(data) || 0 };
}

/** Claims due rows (or one row) and sends them. Never throws. */
export async function runDayOffNotificationWorker(params: {
    admin?: Client; id?: string | null; limit?: number; fetchImpl?: FetchImpl; now?: () => Date;
} = {}): Promise<DayOffNotificationWorkerResult> {
    const result: DayOffNotificationWorkerResult = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, deferred: 0, errors: 0 };
    const now = params.now ?? (() => new Date());
    let admin: Client;
    try { admin = params.admin ?? getServiceClient({ timeoutMs: 5000 }); }
    catch (error) {
        logError(SCOPE, 'Service client unavailable', error);
        return { ...result, errors: 1 };
    }
    const { data, error } = await admin.rpc('claim_day_off_notifications', {
        p_limit: params.limit ?? 20, p_lease_seconds: 90, p_id: params.id ?? null,
    });
    if (error) {
        const code = (error as { code?: string }).code ?? '';
        if (MISSING_FUNCTION_CODES.has(code)) return { ...result, unavailable: true };
        logError(SCOPE, 'Claim failed', { sqlState: code || null });
        return { ...result, errors: 1 };
    }
    const rows = (Array.isArray(data) ? data : []) as DayOffOutboxRow[];
    result.claimed = rows.length;
    const zones = new Map<string, string | null>();
    for (const row of rows) {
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
            ? await deliverDayOffNotification(admin, row, params.fetchImpl)
            : { outcome: 'skipped' as const, sentUserIds: [], error: 'business_gone' };
        const { data: status, error: finishError } = await admin.rpc('finish_day_off_notification', {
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
            logError(SCOPE, 'Day-off notification failed for good', { outboxId: row.id, event: row.event, cause: delivery.error });
        } else result.retried += 1;
    }
    return result;
}

/**
 * After a committed day-off command: send what it queued once the response went out (Next `after`).
 * The RPCs do not return outbox ids, so this claims the due rows (a few). Whatever fails here the
 * booking-notifications cron sends later. Outside a request scope the send runs detached.
 */
export function scheduleDayOffNotifications(): void {
    const send = async () => {
        try {
            await runDayOffNotificationWorker({ limit: 10 });
        } catch (error) {
            logError(SCOPE, 'Immediate day-off notifications failed; the cron retries them', error);
        }
    };
    try {
        after(send);
    } catch {
        void send();
    }
}
