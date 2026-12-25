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
import { readContacts } from './teamDeliveries';
import type { BookingRow, QueueEventType } from './types';
import { first } from './utils';

import { getSiteOrigin } from '@/lib/env';
import { escapeHtml } from '@/lib/htmlEscape';
import { listPushTokens } from '@/lib/pushTokens';

const keyFor = (channel: string, recipient: string) => `${channel}:${createHash('sha256').update(recipient).digest('hex')}`;
const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/** The data an app push of the queue carries: the app opens the ticket; older builds open the booking. */
export type QueuePushData = { type: 'queue'; event: QueueEventType; bookingId: string; entryId: string };

/** The ticket of a walk-in booking, as the message needs it (walk_in_queue_entries, service role). */
export type QueueTicket = { id: string; status: string; close_reason: string | null; /** Taken at the tablet of the reception. */ desk_device_id?: string | null };

const CLOSED_BODY: Record<string, NotificationTextKey> = {
    skipped: 'server.notifications.queueClosedNoShow',
    removed: 'server.notifications.queueClosedRemoved',
    expired: 'server.notifications.queueClosedExpired',
};

/** The title and body of a queue message in `locale` (serverNotifications.queue*). `clientName`: for the team's «Я у мастера». */
export function queueMessageTexts(
    booking: BookingRow,
    type: QueueEventType,
    ticket: QueueTicket,
    locale: NotificationLocale,
    nowMs: number = Date.now(),
    clientName: string | null = null,
) {
    const master = first(booking.staff)?.full_name?.trim() || notificationText(locale, 'server.notifications.master');
    const business = first(booking.biz)?.name?.trim() || notificationText(locale, 'server.notifications.business');
    const service = notificationServiceName(first(booking.services), locale);
    const timezone = first(booking.biz)?.tz || 'Asia/Bishkek';
    // The planned start, never in the past: a waiting ticket whose time has come is «now».
    const start = Math.max(Date.parse(booking.start_at) || nowMs, nowMs);
    const time = formatNotificationTime(new Date(start).toISOString(), timezone);
    const values = { master, business, service, time, client: clientName?.trim() || notificationText(locale, 'server.notifications.queueClient') };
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
        case 'queue_here':
            return { title: notificationText(locale, 'server.notifications.queueHereTitle'),
                body: notificationText(locale, ticket.status === 'skipped' ? 'server.notifications.queueHereSkipped' : 'server.notifications.queueHereRemoved', values) };
        default:
            return { title: notificationText(locale, 'server.notifications.queueClosedTitle'),
                body: notificationText(locale, CLOSED_BODY[ticket.status] ?? 'server.notifications.queueClosedExpired', values) };
    }
}

async function readTicket(admin: SupabaseClient, bookingId: string): Promise<QueueTicket | null> {
    const { data, error } = await admin.from('walk_in_queue_entries')
        .select('id, status, close_reason, desk_device_id')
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
): Promise<{ deliveries: PreparedDelivery[]; reached: Set<string> }> {
    const reached = new Set<string>();
    const deliveries: PreparedDelivery[] = [];
    if (recipients.length === 0) return { deliveries, reached };
    const tokens = await listPushTokens(admin, recipients.map(recipient => recipient.userId));
    const pushed = new Set<string>();
    // One delivery per install, in the language of its first recipient (a shared install gets one).
    for (const { userId, locale, access } of recipients) {
        for (const { token } of tokens.filter(row => row.user_id === userId)) {
            reached.add(userId);
            if (pushed.has(token)) continue;
            pushed.add(token);
            const { title, body } = texts(locale);
            deliveries.push({ ...(access ? { recipient: { userId, access } } : {}), key: keyFor('push', token), channel: 'push', payload: {
                to: token, title: oneLine(title).slice(0, 100), body: oneLine(body).slice(0, 240),
                data, sound: 'default', priority: 'high', channelId: 'default',
            } });
        }
    }
    return { deliveries, reached };
}

function telegramDelivery(chatId: number, text: { title: string; body: string }, recipient?: TeamRecipientAccess, link?: { url: string; text: string }): PreparedDelivery {
    return {
        ...(recipient ? { recipient } : {}), key: keyFor('telegram', String(chatId)), channel: 'telegram',
        payload: {
            chat_id: chatId, parse_mode: 'HTML', disable_web_page_preview: true,
            text: `<b>${escapeHtml(text.title)}</b>\n${escapeHtml(text.body)}${link ? `\n\n<a href="${escapeHtml(link.url)}">${escapeHtml(link.text)}</a>` : ''}`,
        },
    };
}

/** The team: push to those who have the app, Telegram to the others who linked it; a shared chat gets one message. */
async function teamDeliveries(
    admin: SupabaseClient,
    recipients: Array<PushRecipient & Required<Pick<PushRecipient, 'access'>>>,
    texts: (locale: NotificationLocale) => { title: string; body: string },
    data: QueuePushData,
): Promise<PreparedDelivery[]> {
    const { deliveries, reached } = await pushDeliveries(admin, recipients, texts, data);
    const others = recipients.filter(({ userId }, index) => !reached.has(userId) && recipients.findIndex(other => other.userId === userId) === index);
    if (others.length === 0) return deliveries;
    const contacts = await readContacts(admin, others.map(({ userId }) => userId), null);
    const chats = new Set<number>();
    for (const { userId, locale, access } of others) {
        const chat = contacts.get(userId)?.telegramId;
        if (!chat || chats.has(chat)) continue;
        chats.add(chat);
        deliveries.push(telegramDelivery(chat, texts(locale), { userId, access }));
    }
    return deliveries;
}

/**
 * The deliveries of one walk-in queue message (docs/WALK_IN_QUEUE.md §7). queue_joined (a client queued
 * themself) goes to the master's account and to the owner and managers of the business, each through one
 * channel; a place taken at the tablet of the reception only to the master while something reaches them, because
 * there every client joins by themself and the owner has «Ресепшен» to look at. queue_here («Я у мастера» against a
 * closed place) goes to the master and to the owner and managers. The others go to the client of the ticket. The channel is the first that reaches the person: push
 * to the app (every install), else Telegram (linked, verified, not switched off). E-mail is too slow for «come in»;
 * WhatsApp is not used in v1 (owner decision of 4 December 2026). A ticket without an account (a name and
 * a phone from the desk) gets nothing: the salon calls the person aloud. Empty = nobody to tell (the worker
 * closes the event as obsolete 'no_channel'). No quiet hours: the queue lives in working hours only.
 * private.walk_in_told_by(client) repeats this choice, so that the ticket says beforehand how «come in» will reach
 * the client and whether the salon has to call aloud: change both together.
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

    if (type === 'queue_joined' || type === 'queue_here') {
        const biz = first(booking.biz);
        const masterUserId = first(booking.staff)?.user_id ?? null;
        const master = masterUserId ? [{ userId: masterUserId, locale: await readLocale(admin, masterUserId), access: 'staff' as const }] : [];
        if (type === 'queue_joined' && ticket.desk_device_id) {
            const told = await teamDeliveries(admin, master, texts, data);
            if (told.length > 0) return told;
        }
        const managers = await listManagerPushRecipients(admin, biz?.id, biz?.owner_id);
        const client = type === 'queue_here' && booking.client_id && !booking.client_name
            ? (await new ParticipantDataService(admin, admin, true).getClientData(booking)).name : booking.client_name;
        return teamDeliveries(admin, [...master, ...managers.map(manager => ({ ...manager, access: 'manager' as const }))],
            locale => queueMessageTexts(booking, type, ticket, locale, nowMs, client), data);
    }

    if (!booking.client_id) return [];
    const client = await new ParticipantDataService(admin, admin, true).getClientData(booking);
    const locale = notificationLocale(client.locale);
    const pushed = await pushDeliveries(admin, [{ userId: booking.client_id, locale }], texts, data);
    if (pushed.deliveries.length > 0) return pushed.deliveries;

    if (client.telegramId && client.notifyTelegram && client.telegramVerified) {
        // «Я у мастера» is pressed on that page.
        const link = type === 'queue_closed' && ['skipped', 'removed'].includes(ticket.status)
            ? { url: `${getSiteOrigin()}/cabinet/queue?entry=${ticket.id}`, text: notificationText(locale, 'server.notifications.queueOpenTicket') } : undefined;
        return [telegramDelivery(client.telegramId, texts(locale), undefined, link)];
    }
    return [];
}
