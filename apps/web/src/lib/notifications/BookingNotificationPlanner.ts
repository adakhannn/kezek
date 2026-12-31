import type { SupabaseClient } from '@supabase/supabase-js';

import { ParticipantDataService } from './ParticipantDataService';
import { teamDetailsFor } from './deskRecipients';
import { buildBookingEmailPayload } from './emailPayload';
import { buildEmailRecipients } from './emailRecipients';
import { listManagerPushRecipients } from './managerPushRecipients';
import { buildPushMessage, buildTelegramText } from './messageBuilders';
import { notificationLocale } from './notificationText';
import type { PreparedDelivery, TeamRecipientAccess } from './outboxTypes';
import { deliveryKey as keyFor, planTeamDeliveries, type TeamRecipient } from './teamDeliveries';
import { uniqueTelegramRecipients } from './telegramRecipients';
import { isReminderType, type BookingDetails, type BookingEventType, type BookingRow, type ParticipantData } from './types';
import { first, normalizeEmails } from './utils';
import { appReaches, whatsAppDelivers, whatsappRecipientPhone } from './whatsappRecipients';
import { bookingWhatsAppTemplateName, buildBookingWhatsAppTemplatePayload } from './whatsappTemplates';

import { readWhatsAppAllowance } from '@/lib/billing/planAccess';
import { readBookingCancellation, readBookingMove, type BookingMove } from '@/lib/bookingHistoryService';
import { canMove } from '@/lib/bookingReply/bookings';
import { reminderKeyboard } from '@/lib/bookingReply/buttons';
import { getEmailFrom, getSiteOrigin, getTimezone } from '@/lib/env';
import { listPushTokens } from '@/lib/pushTokens';

/** A participant who receives nothing: staff and owner of a client-only message are not looked up. */
const NO_RECIPIENT: ParticipantData = {
    email: null, notificationEmails: [], name: null, phone: null, whatsappPhone: null, telegramId: null,
    notifyEmail: false, notifyWhatsApp: false, notifyTelegram: false, whatsappVerified: false, telegramVerified: false,
};

/**
 * Selection and rendering only. No provider calls, credentials or swallowed DB failures.
 * Each recipient's message is rendered in that recipient's preferred_locale (FE-10): client, staff
 * and owner may each get another language; a shared address/chat/number gets the first one's.
 * audience 'client' (reminders) loads and addresses the client only.
 */
export async function prepareBookingNotificationContext(participants: ParticipantDataService, booking: BookingRow, audience: 'all' | 'client' = 'all') {
    const biz = first(booking.biz);
    const staff = first(booking.staff);
    const [clientData, staffData, ownerData] = await Promise.all([
        participants.getClientData(booking),
        audience === 'all' ? participants.getStaffData(staff) : NO_RECIPIENT,
        audience === 'all' ? participants.getOwnerData(biz) : NO_RECIPIENT,
    ]);
    const origin = getSiteOrigin();
    const timezone = biz?.tz === null ? getTimezone() : biz?.tz;
    if (typeof timezone !== 'string') throw new Error('NOTIFICATION_TIMEZONE_MISSING');
    try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(0); }
    catch { throw new Error('NOTIFICATION_TIMEZONE_INVALID'); }
    const details: BookingDetails = {
        booking, biz, staff, service: first(booking.services), branch: first(booking.branches),
        clientName: clientData.name, clientEmail: clientData.email, clientPhone: clientData.phone,
        timezone, origin,
    };
    return { details, clientData, staffData, ownerData };
}

/**
 * The deliveries of one outbox event. Confirmations, cancellations and holds go to client, staff,
 * owner and the business addresses; reminders (24 h / 2 h before the visit) to the client only,
 * on the same channels and with the same opt-outs.
 * One message a person (owner decision of 1 January 2027), through the first channel that reaches them: Telegram, the app, WhatsApp (the client only:
 * it costs money), a letter. Telegram comes before the app because it says when a chat is closed, while a phone with its notifications switched off
 * says nothing. When an address turns out to be gone, the worker plans once more (outboxWorker.ts) and the next channel is taken.
 * A cancellation (docs/BOOKING_CANCELLATION.md) tells the client the reason and where to book again, and the team who
 * cancelled and why; the team member who did it gets no message about their own action. A confirmation of a booking the
 * business moved tells the client where it was, and the team hears through one channel a person (planMoveForTeam).
 */
export async function planBookingNotifications(admin: SupabaseClient, booking: BookingRow, type: BookingEventType): Promise<PreparedDelivery[]> {
    const reminder = isReminderType(type);
    const { details, clientData, ...team } = await prepareBookingNotificationContext(
        new ParticipantDataService(admin, admin, true), booking, reminder ? 'client' : 'all');
    const biz = details.biz;
    const move = type === 'confirm' ? await readBookingMove(admin, booking.id) : null;
    details.move = move;
    const cancellation = type === 'cancel' ? await readBookingCancellation(admin, booking.id) : null;
    details.cancellation = cancellation;
    const didIt = (userId: string | null | undefined) => cancellation?.by === 'business' && !!userId && userId === cancellation.actorId;
    const own = { staff: didIt(details.staff?.user_id), owner: didIt(biz?.owner_id) };
    const staffData = own.staff || move ? NO_RECIPIENT : team.staffData;
    const ownerData = own.owner || move ? NO_RECIPIENT : team.ownerData;
    // Who must still belong to the team when a retry goes out; an address the business itself listed is not a person's.
    const person = (role: string): { recipient?: TeamRecipientAccess } => {
        const userId = role === 'staff' ? details.staff?.user_id : role === 'owner' ? biz?.owner_id : null;
        return userId ? { recipient: { userId, access: role === 'staff' ? 'staff' : 'manager' } } : {};
    };
    const deliveries: PreparedDelivery[] = [];
    const telegram = uniqueTelegramRecipients(clientData, staffData, ownerData);
    // Whom a message is already on its way to; a chat two of them share tells both. `proven`: the addresses that are surely this person's. One that
    // anybody can type, into a profile or on the card of a master, must not take a letter away from its real reader.
    const people = [
        { userId: booking.client_id, data: clientData, proven: clientData.notificationEmails, did: false },
        { userId: details.staff?.user_id, data: staffData, proven: team.staffData.notificationEmails, did: own.staff },
        { userId: biz?.owner_id, data: ownerData, proven: [...team.ownerData.notificationEmails, team.ownerData.email ?? ''], did: own.owner },
    ].map(one => ({ ...one, told: telegram.some(({ data }) => data.telegramId === one.data.telegramId) }));
    const isTold = (userId: string | null) => people.some(one => one.told && !!userId && one.userId === userId);
    const tell = (userId: string | null) => people.forEach(one => { one.told ||= !!userId && one.userId === userId; });
    for (const { role, data } of telegram) {
        deliveries.push({ ...person(role), key: keyFor('telegram', String(data.telegramId)), channel: 'telegram', payload: {
            chat_id: data.telegramId, text: buildTelegramText(details, type, notificationLocale(data.locale), role === 'client' ? 'client' : 'team'), parse_mode: 'HTML', disable_web_page_preview: true,
            // «Отменить» and «Перенести» right under the reminder (docs/BOOKING_CANCELLATION.md).
            ...(reminder && role === 'client' ? { reply_markup: reminderKeyboard(booking.id, canMove(booking), notificationLocale(data.locale)) } : {}),
        } });
    }
    // Push to the app (owner decision 2026-11-25), for whoever Telegram does not reach: the client for confirm, cancel and both reminders,
    // the master's linked account for confirm and cancel; a hold is not pushed. For confirm and cancel
    // also the owner and the co-owner accounts of the business (O2, 2026-11-26), so a new or
    // cancelled booking reaches whoever manages it from the app. No profile flag exists for push; a
    // registered token is the opt-in, and the app's Profile switch removes it. One delivery per install;
    // a shared install gets one message in the language of the first recipient, like a shared Telegram chat.
    const staffEvent = (type === 'confirm' && !move) || type === 'cancel';
    const managers = staffEvent ? await listManagerPushRecipients(admin, biz?.id, biz?.owner_id) : [];
    type PushPerson = { userId: string | null; locale: ParticipantData['locale']; audience: 'client' | 'team'; access: TeamRecipientAccess['access'] | null };
    const pushPeople: PushPerson[] = type === 'hold' ? [] : [
        { userId: booking.client_id, locale: clientData.locale, audience: 'client', access: null },
        ...(staffEvent ? [{ userId: details.staff?.user_id ?? null, locale: team.staffData.locale, audience: 'team' as const, access: 'staff' as const }] : []),
        ...managers.map(manager => ({ userId: manager.userId, locale: manager.locale, audience: 'team' as const, access: 'manager' as const })),
    ];
    const pushRecipients = pushPeople.filter((recipient): recipient is PushPerson & { userId: string } =>
        Boolean(recipient.userId) && !isTold(recipient.userId) && !(recipient.audience === 'team' && didIt(recipient.userId)));
    const tokens = pushRecipients.length > 0 ? await listPushTokens(admin, pushRecipients.map(recipient => recipient.userId)) : [];
    const pushed = new Set<string>();
    for (const { userId, locale, audience, access } of pushRecipients) {
        for (const { token } of tokens.filter(row => row.user_id === userId)) {
            if (pushed.has(token)) continue;
            pushed.add(token);
            const { title, body } = buildPushMessage(details, type, notificationLocale(locale), audience);
            deliveries.push({ ...(access ? { recipient: { userId, access } } : {}), key: keyFor('push', token), channel: 'push', payload: {
                to: token, title, body, data: { bookingId: booking.id, type },
                sound: 'default', priority: 'high', channelId: 'default',
            } });
        }
        if (appReaches(tokens, userId)) tell(userId);
    }
    // WhatsApp: Kelchi pays Meta for every message and a business has so many a month (docs/billing/TARIFFS.md §4), so they are kept
    // for the clients who have neither the app nor Telegram. Only as an approved template (R25-07). No template for this type, or no messages
    // left (null = no limit): this channel alone is left out.
    const templateName = bookingWhatsAppTemplateName(type);
    const phone = people[0].told ? null : whatsappRecipientPhone(clientData)?.replace(/\D/g, '');
    if (templateName && phone && (!biz?.id || await readWhatsAppAllowance(admin, biz.id) !== 0)) {
        const key = keyFor('whatsapp', phone);
        deliveries.push({ key, channel: 'whatsapp',
            payload: buildBookingWhatsAppTemplatePayload(phone, details, type, templateName, notificationLocale(clientData.locale)) });
        // The template says nothing of a move and its reason, so the letter that does goes as well.
        if (!move && await whatsAppDelivers(admin, key)) tell(booking.client_id);
    }
    // Letters are for whoever nothing above reaches and who does not know already. A proven address of somebody who does gets none, whoever it is listed
    // for; an address on the card of a master proves nothing: it is often the owner's or the mailbox of the whole business, which keep their own letter.
    // An empty EMAIL_FROM means e-mail notifications are off (env.ts): plan no e-mail deliveries
    // rather than ones with from: '' that fail at the provider on every event (R25-13).
    const from = getEmailFrom().trim();
    const [client, master, owner] = people.map(({ told, did }) => told || did);
    const readAlready = new Set(people.flatMap(({ told, did, proven }) => told || did ? proven : []).map(address => address.trim().toLowerCase()));
    const businessAddresses = new Set(normalizeEmails(biz?.email_notify_to ?? []).map(address => address.toLowerCase()));
    // A reminder needs no calendar file (the confirmation carried it) and no business addresses.
    const emailRecipients = !from ? [] : buildEmailRecipients(
        client ? NO_RECIPIENT : clientData, master ? NO_RECIPIENT : team.staffData, owner ? NO_RECIPIENT : team.ownerData, reminder ? null : biz)
        .filter(recipient => (!move || recipient.role === 'client') && !readAlready.has(recipient.email));
    for (const recipient of emailRecipients) {
        deliveries.push({
            ...(businessAddresses.has(recipient.email) ? {} : person(recipient.role)), key: keyFor('email', recipient.email), channel: 'email',
            payload: buildBookingEmailPayload(reminder ? { ...recipient, withIcs: false } : recipient, details, type, { from, replyTo: team.ownerData.email ?? undefined }),
        });
    }
    if (move) deliveries.push(...await planMoveForTeam(admin, details, move, from, deliveries.map(({ key }) => key)));
    if (deliveries.length > 200) throw new Error('NOTIFICATION_RECIPIENT_LIMIT');
    return deliveries;
}

/**
 * A booking the business moved (docs/BOOKING_CANCELLATION.md): the master it was taken from, the master who has it now and
 * the managers, one message each; never the person who moved it. A master without an account is written to at the card's e-mail.
 */
async function planMoveForTeam(admin: SupabaseClient, details: BookingDetails, move: BookingMove, from: string, taken: string[]): Promise<PreparedDelivery[]> {
    const { biz, staff, booking } = details;
    const ownerId = biz?.owner_id ?? null;
    const detailsFor = await teamDetailsFor(admin, details, move.managerIds);
    const recipients: TeamRecipient[] = [
        ...(staff ? [{ userId: staff.user_id ?? null, name: staff.full_name, email: staff.email, role: 'staff' as const,
            details: { ...details, moveFor: move.staff_changed ? 'new_master' as const : 'master' as const } }] : []),
        ...(move.oldMaster ? [{ ...move.oldMaster, role: 'staff' as const, details: { ...details, moveFor: 'old_master' as const } }] : []),
        ...move.managerIds.map((userId) => {
            const { details: own, access } = detailsFor(userId);
            return { userId, access, role: userId === ownerId ? 'owner' as const : 'administrator' as const, details: { ...own, moveFor: 'manager' as const } };
        }),
    ].filter(({ userId }) => !userId || (userId !== move.actorId && userId !== booking.client_id));
    return planTeamDeliveries(admin, recipients, 'confirm', {
        from, bookingId: booking.id, ownerId, taken, fallback: { emails: biz?.email_notify_to ?? null, details: { ...details, moveFor: 'manager' } },
    });
}
