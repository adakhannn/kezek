import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { ParticipantDataService } from './ParticipantDataService';
import { listManagerPushRecipients } from './managerPushRecipients';
import {
    formatNotificationTime,
    notificationLocale,
    notificationServiceName,
    notificationText,
    type NotificationLocale,
    type NotificationTextKey,
} from './notificationText';
import type { PreparedDelivery, TeamRecipientAccess } from './outboxTypes';
import type { BookingRow, QueueEventType } from './types';
import { first } from './utils';

import { escapeHtml } from '@/lib/htmlEscape';
import { listPushTokens } from '@/lib/pushTokens';

const keyFor = (channel: string, recipient: string) => `${channel}:${createHash('sha256').update(recipient).digest('hex')}`;
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/** The data an app push of the queue carries: the app opens the ticket; older builds open the booking. */
export type QueuePushData = { type: 'queue'; event: QueueEventType; bookingId: string; entryId: string };

/** The ticket of a walk-in booking, as the message needs it (walk_in_queue_entries, service role). */
export type QueueTicket = { id: string; status: string; close_reason: string | null };

const CLOSED_BODY: Record<string, NotificationTextKey> = {
    skipped: 'server.notifications.queueClosedNoShow',
    removed: 'server.notifications.queueClosedRemoved',
    expired: 'server.notifications.queueClosedExpired',
};

/** The title and body of a queue message in `locale` (serverNotifications.queue*). */
export function queueMessageTexts(
    booking: BookingRow,
    type: QueueEventType,
    ticket: QueueTicket,
    locale: NotificationLocale,
    nowMs: number = Date.now(),
) {
    const master = first(booking.staff)?.full_name?.trim() || notificationText(locale, 'server.notifications.master');
    const business = first(booking.biz)?.name?.trim() || notificationText(locale, 'server.notifications.business');
    const service = notificationServiceName(first(booking.services), locale);
    const timezone = first(booking.biz)?.tz || 'Asia/Bishkek';
    // The planned start, never in the past: a waiting ticket whose time has come is «now».
    const start = Math.max(Date.parse(booking.start_at) || nowMs, nowMs);
    const time = formatNotificationTime(new Date(start).toISOString(), timezone);
    const values = { master, business, service, time };
    switch (type) {
        case 'queue_joined':
            return { title: notificationText(locale, 'server.notifications.queueJoinedTitle'),
                body: notificationText(locale, 'server.notifications.queueJoinedBody', values) };
        case 'queue_next':
            return { title: notificationText(locale, 'server.notifications.queueNextTitle'),
                body: notificationText(locale, 'server.notifications.queueNextBody', values) };
        case 'queue_called':
            return { title: notificationText(locale, 'server.notifications.queueCalledTitle'),
                body: notificationText(locale, 'server.notifications.queueCalledBody', values) };
        default:
            return { title: notificationText(locale, 'server.notifications.queueClosedTitle'),
                body: notificationText(locale, CLOSED_BODY[ticket.status] ?? 'server.notifications.queueClosedExpired', values) };
    }
}

async function readTicket(admin: SupabaseClient, bookingId: string): Promise<QueueTicket | null> {
    const { data, error } = await admin.from('walk_in_queue_entries')
        .select('id, status, close_reason')
        .eq('booking_id', bookingId)
        .maybeSingle<QueueTicket>();
    if (error) throw new Error('QUEUE_TICKET_READ_FAILED');
    return data ?? null;
}

async function readLocale(admin: SupabaseClient, userId: string): Promise<NotificationLocale> {
    const { data, error } = await admin.from('profiles').select('preferred_locale').eq('id', userId).maybeSingle<{ preferred_locale: string | null }>();
    if (error) throw new Error('QUEUE_PROFILE_READ_FAILED');
    return notificationLocale(data?.preferred_locale ?? null);
}

/** `access`: a team member, checked again before every attempt (TeamRecipientAccess). */
type PushRecipient = { userId: string; locale: NotificationLocale; access?: TeamRecipientAccess['access'] };

async function pushDeliveries(
    admin: SupabaseClient,
    recipients: PushRecipient[],
    texts: (locale: NotificationLocale) => { title: string; body: string },
    data: QueuePushData,
): Promise<PreparedDelivery[]> {
    if (recipients.length === 0) return [];
    const tokens = await listPushTokens(admin, recipients.map(recipient => recipient.userId));
    const pushed = new Set<string>();
    const deliveries: PreparedDelivery[] = [];
    // One delivery per install, in the language of its first recipient (a shared install gets one).
    for (const { userId, locale, access } of recipients) {
        for (const { token } of tokens.filter(row => row.user_id === userId)) {
            if (pushed.has(token)) continue;
            pushed.add(token);
            const { title, body } = texts(locale);
            deliveries.push({ ...(access ? { recipient: { userId, access } } : {}), key: keyFor('push', token), channel: 'push', payload: {
                to: token, title: oneLine(title).slice(0, 100), body: oneLine(body).slice(0, 240),
                data, sound: 'default', priority: 'high', channelId: 'default',
            } });
        }
    }
    return deliveries;
}

/**
 * The deliveries of one walk-in queue message (docs/WALK_IN_QUEUE.md §7). queue_joined (a client queued
 * themself) goes by push to the master's account and to the owner and managers of the business. The
 * others go to the client of the ticket through one channel, the first that reaches them: push to the app
 * (every install), else Telegram (linked, verified, not switched off). E-mail is too slow for «come in»;
 * WhatsApp is not used in v1 (owner decision of 4 December 2026). A ticket without an account (a name and
 * a phone from the desk) gets nothing: the salon calls the person aloud. Empty = nobody to tell (the worker
 * closes the event as obsolete 'no_channel'). No quiet hours: the queue lives in working hours only.
 */
export async function planQueueEvent(
    admin: SupabaseClient,
    booking: BookingRow,
    type: QueueEventType,
    nowMs: number = Date.now(),
): Promise<PreparedDelivery[]> {
    const ticket = await readTicket(admin, booking.id);
    if (!ticket) return [];
    const data: QueuePushData = { type: 'queue', event: type, bookingId: booking.id, entryId: ticket.id };
    const texts = (locale: NotificationLocale) => queueMessageTexts(booking, type, ticket, locale, nowMs);

    if (type === 'queue_joined') {
        const biz = first(booking.biz);
        const masterUserId = first(booking.staff)?.user_id ?? null;
        const managers = await listManagerPushRecipients(admin, biz?.id, biz?.owner_id);
        const recipients: PushRecipient[] = [
            ...(masterUserId ? [{ userId: masterUserId, locale: await readLocale(admin, masterUserId), access: 'staff' as const }] : []),
            ...managers.map(manager => ({ ...manager, access: 'manager' as const })),
        ];
        return pushDeliveries(admin, recipients, texts, data);
    }

    if (!booking.client_id) return [];
    const client = await new ParticipantDataService(admin, admin, true).getClientData(booking);
    const locale = notificationLocale(client.locale);
    const pushed = await pushDeliveries(admin, [{ userId: booking.client_id, locale }], texts, data);
    if (pushed.length > 0) return pushed;

    if (client.telegramId && client.notifyTelegram && client.telegramVerified) {
        const { title, body } = texts(locale);
        return [{
            key: keyFor('telegram', String(client.telegramId)), channel: 'telegram',
            payload: {
                chat_id: client.telegramId, parse_mode: 'HTML', disable_web_page_preview: true,
                text: `<b>${escapeHtml(title)}</b>\n${escapeHtml(body)}`,
            },
        }];
    }
    return [];
}
