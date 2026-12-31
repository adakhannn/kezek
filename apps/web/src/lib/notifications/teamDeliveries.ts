import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { buildBookingEmailPayload } from './emailPayload';
import { buildPushMessage, buildTelegramText } from './messageBuilders';
import { notificationLocale, type NotificationLocale } from './notificationText';
import type { PreparedDelivery, TeamRecipientAccess } from './outboxTypes';
import type { BookingDetails, BookingMessageType, RoleKey } from './types';
import { normalizeEmails } from './utils';
import { appReaches } from './whatsappRecipients';

import { listPushTokens } from '@/lib/pushTokens';

export const deliveryKey = (channel: string, recipient: string) => `${channel}:${createHash('sha256').update(recipient).digest('hex')}`;

/** A team member to tell. `details` hold what this person reads; `email` is the card's, for a master without an account. */
export type TeamRecipient = { userId: string | null; name?: string | null; email?: string | null; role: Exclude<RoleKey, 'client'>; details: BookingDetails;
    /** What they must still be when a retry goes out; by default a master for role staff, else a manager. */
    access?: TeamRecipientAccess['access'] };

type Contact = { name: string | null; locale: NotificationLocale; telegramId: number | null; emails: string[] };

/** The addresses each account proved and left switched on; the owner of the business also has the sign-in address. */
export async function readContacts(admin: SupabaseClient, userIds: string[], ownerId: string | null): Promise<Map<string, Contact & { notifyEmail: boolean }>> {
    const [profiles, addresses, owner] = await Promise.all([
        admin.from('profiles').select('id, full_name, preferred_locale, notify_email, telegram_id, notify_telegram, telegram_verified').in('id', userIds),
        admin.from('user_notification_emails').select('user_id, email').in('user_id', userIds).eq('verified', true).eq('enabled', true),
        ownerId && userIds.includes(ownerId) ? admin.auth.admin.getUserById(ownerId) : null,
    ]);
    if (profiles.error || addresses.error || owner?.error) throw new Error('TEAM_CONTACTS_READ_FAILED');
    return new Map(userIds.map((userId) => {
        const profile = (profiles.data ?? []).find((row) => row.id === userId);
        const proven = (addresses.data ?? []).filter((row) => row.user_id === userId).map((row) => row.email as string);
        const signIn = userId === ownerId && proven.length === 0 ? [owner?.data.user?.email] : [];
        return [userId, {
            name: profile?.full_name ?? null,
            locale: notificationLocale(profile?.preferred_locale),
            telegramId: profile?.telegram_id && profile.telegram_verified && profile.notify_telegram !== false ? Number(profile.telegram_id) : null,
            notifyEmail: profile?.notify_email !== false,
            emails: profile?.notify_email === false ? [] : normalizeEmails([...proven, ...signIn]),
        }];
    }));
}

/**
 * One message per person, through the first channel that reaches them: Telegram, else the app, else e-mail, the order of every message about a
 * booking (BookingNotificationPlanner.ts, docs/BOOKING_CANCELLATION.md). A person listed twice gets the first; an address, chat or install another message of the
 * event already uses (`taken`) is left out. When nobody is reached, `fallback` (the business's addresses) gets an e-mail.
 */
export async function planTeamDeliveries(admin: SupabaseClient, recipients: TeamRecipient[], type: BookingMessageType, options: {
    from: string; bookingId: string; ownerId: string | null; taken?: Iterable<string>; fallback?: { emails: string[] | null; details: BookingDetails };
}): Promise<PreparedDelivery[]> {
    const { from, bookingId, ownerId } = options;
    const people = recipients.filter((one, index) => !one.userId || recipients.findIndex((other) => other.userId === one.userId) === index);
    const userIds = people.flatMap((one) => one.userId ?? []);
    const contacts = userIds.length ? await readContacts(admin, userIds, ownerId) : new Map<string, Contact & { notifyEmail: boolean }>();
    const tokens = userIds.length ? await listPushTokens(admin, userIds) : [];
    const taken = new Set(options.taken);
    const planned = new Map<string, PreparedDelivery>();
    const plan = (delivery: PreparedDelivery) => { if (!taken.has(delivery.key) && !planned.has(delivery.key)) planned.set(delivery.key, delivery); };
    const email = (address: string, name: string | null, locale: NotificationLocale, role: RoleKey, details: BookingDetails, recipient?: TeamRecipientAccess) =>
        plan({ ...(recipient ? { recipient } : {}), key: deliveryKey('email', address), channel: 'email', payload: buildBookingEmailPayload({ email: address, name, role, locale }, details, type, { from }) });

    for (const person of people) {
        const contact = person.userId ? contacts.get(person.userId) : undefined;
        const locale = contact?.locale ?? 'ru';
        const recipient = person.userId ? { userId: person.userId, access: person.access ?? (person.role === 'staff' ? 'staff' as const : 'manager' as const) } : undefined;
        const installs = tokens.filter((row) => row.user_id === person.userId);
        const card = contact?.notifyEmail === false ? [] : normalizeEmails([person.email]);
        const emails = contact?.emails.length ? contact.emails : card;
        if (contact?.telegramId) {
            plan({ ...(recipient ? { recipient } : {}), key: deliveryKey('telegram', String(contact.telegramId)), channel: 'telegram', payload: {
                chat_id: contact.telegramId, text: buildTelegramText(person.details, type, locale, 'team'), parse_mode: 'HTML', disable_web_page_preview: true,
            } });
            continue;
        }
        const { title, body } = buildPushMessage(person.details, type, locale, 'team');
        for (const { token } of installs) plan({ ...(recipient ? { recipient } : {}), key: deliveryKey('push', token), channel: 'push', payload: {
            to: token, title, body, data: { bookingId, type }, sound: 'default', priority: 'high', channelId: 'default',
        } });
        if (from && !appReaches(tokens, person.userId)) {
            for (const address of emails) email(address, contact?.name ?? person.name ?? null, locale, person.role, person.details, recipient);
        }
    }
    if (planned.size === 0 && options.fallback && from) {
        for (const address of normalizeEmails(options.fallback.emails ?? [])) email(address, null, 'ru', 'administrator', options.fallback.details);
    }
    return [...planned.values()];
}
