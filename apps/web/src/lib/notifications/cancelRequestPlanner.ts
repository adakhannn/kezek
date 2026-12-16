import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { buildBookingEmailPayload } from './emailPayload';
import { buildPushMessage, buildTelegramText } from './messageBuilders';
import { notificationLocale, type NotificationLocale } from './notificationText';
import type { PreparedDelivery } from './outboxTypes';
import type { BookingDetails, BookingRow, CancelRequestEventType } from './types';
import { first, normalizeEmails } from './utils';

import { getEmailFrom, getSiteOrigin, getTimezone } from '@/lib/env';
import { listPushTokens } from '@/lib/pushTokens';

const keyFor = (channel: string, recipient: string) => `${channel}:${createHash('sha256').update(recipient).digest('hex')}`;

type Notice = { staff_name: string | null; reason_code: string | null; reason_text: string | null; recipients: string[] };
type Contact = { userId: string; name: string | null; locale: NotificationLocale; telegramId: number | null; emails: string[] };

async function readNotice(admin: SupabaseClient, eventId: string): Promise<Notice | null> {
    const { data, error } = await admin.rpc('booking_cancel_request_notice', { p_event_id: eventId });
    if (error) throw new Error('CANCEL_REQUEST_NOTICE_READ_FAILED');
    const row = data as Partial<Notice> | null;
    return row && Array.isArray(row.recipients) ? { staff_name: row.staff_name ?? null, reason_code: row.reason_code ?? null, reason_text: row.reason_text ?? null, recipients: row.recipients } : null;
}

/** The addresses each account proved and left switched on; the owner of the business also has the sign-in address. */
async function readContacts(admin: SupabaseClient, userIds: string[], ownerId: string | null): Promise<Contact[]> {
    const [profiles, addresses, owner] = await Promise.all([
        admin.from('profiles').select('id, full_name, preferred_locale, notify_email, telegram_id, notify_telegram, telegram_verified').in('id', userIds),
        admin.from('user_notification_emails').select('user_id, email').in('user_id', userIds).eq('verified', true).eq('enabled', true),
        ownerId && userIds.includes(ownerId) ? admin.auth.admin.getUserById(ownerId) : null,
    ]);
    if (profiles.error || addresses.error || owner?.error) throw new Error('CANCEL_REQUEST_CONTACTS_READ_FAILED');
    return userIds.map((userId) => {
        const profile = (profiles.data ?? []).find((row) => row.id === userId);
        const proven = (addresses.data ?? []).filter((row) => row.user_id === userId).map((row) => row.email as string);
        const signIn = userId === ownerId && proven.length === 0 ? [owner?.data.user?.email] : [];
        return {
            userId,
            name: profile?.full_name ?? null,
            locale: notificationLocale(profile?.preferred_locale),
            telegramId: profile?.telegram_id && profile.telegram_verified && profile.notify_telegram !== false ? Number(profile.telegram_id) : null,
            emails: profile?.notify_email === false ? [] : normalizeEmails([...proven, ...signIn]),
        };
    });
}

/**
 * The deliveries of «Мастер не сможет принять» (to the owner, admins, managers and the branch's admins) and of the
 * answer «Запись остаётся» (to the master); docs/BOOKING_CANCELLATION.md. One message per person, through the first
 * channel that reaches them: the app, else Telegram, else e-mail. When a request reaches nobody that way it goes to the
 * business's own notification addresses. Never to the client. Empty: the request was settled meanwhile, or nobody to tell.
 */
export async function planCancelRequest(admin: SupabaseClient, booking: BookingRow, type: CancelRequestEventType, eventId: string): Promise<PreparedDelivery[]> {
    const notice = await readNotice(admin, eventId);
    if (!notice) return [];
    const biz = first(booking.biz);
    const details: BookingDetails = {
        booking, biz, staff: first(booking.staff), service: first(booking.services), branch: first(booking.branches),
        clientName: booking.client_name, clientEmail: null, clientPhone: booking.client_phone,
        timezone: biz?.tz || getTimezone(), origin: getSiteOrigin(), cancelRequest: notice,
    };
    const from = getEmailFrom().trim();
    const email = (address: string, name: string | null, locale: NotificationLocale, role: 'owner' | 'admin' | 'staff'): PreparedDelivery => ({
        key: keyFor('email', address), channel: 'email', payload: buildBookingEmailPayload({ email: address, name, role, locale }, details, type, { from }),
    });

    const contacts = notice.recipients.length ? await readContacts(admin, notice.recipients, biz?.owner_id ?? null) : [];
    const tokens = contacts.length ? await listPushTokens(admin, notice.recipients) : [];
    const planned = new Map<string, PreparedDelivery>();
    const plan = (delivery: PreparedDelivery) => { if (!planned.has(delivery.key)) planned.set(delivery.key, delivery); };
    for (const contact of contacts) {
        const installs = tokens.filter((row) => row.user_id === contact.userId);
        if (installs.length) {
            const { title, body } = buildPushMessage(details, type, contact.locale, 'team');
            for (const { token } of installs) plan({ key: keyFor('push', token), channel: 'push', payload: {
                to: token, title, body, data: { bookingId: booking.id, type }, sound: 'default', priority: 'high', channelId: 'default',
            } });
        } else if (contact.telegramId) {
            plan({ key: keyFor('telegram', String(contact.telegramId)), channel: 'telegram', payload: {
                chat_id: contact.telegramId, text: buildTelegramText(details, type, contact.locale, 'team'), parse_mode: 'HTML', disable_web_page_preview: true,
            } });
        } else if (from && contact.emails.length) {
            const role = type === 'cancel_request_declined' ? 'staff' : contact.userId === biz?.owner_id ? 'owner' : 'admin';
            for (const address of contact.emails) plan(email(address, contact.name, contact.locale, role));
        }
    }
    if (planned.size === 0 && type === 'cancel_request' && from) {
        for (const address of normalizeEmails(biz?.email_notify_to ?? [])) plan(email(address, null, 'ru', 'admin'));
    }
    return [...planned.values()].slice(0, 200);
}
