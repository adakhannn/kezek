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
import { whatsappRecipientPhone } from './whatsappRecipients';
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
 * on the same channels and with the same opt-outs. Each channel is one block over the same
 * participants plus its transport branch; push goes to the client and, for confirm/cancel, the master, the owner and the business managers.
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
    const own = { client: false, staff: didIt(details.staff?.user_id), owner: didIt(biz?.owner_id), administrator: false };
    const staffData = own.staff || move ? NO_RECIPIENT : team.staffData;
    const ownerData = own.owner || move ? NO_RECIPIENT : team.ownerData;
    // An empty EMAIL_FROM means e-mail notifications are off (env.ts): plan no e-mail deliveries
    // rather than ones with from: '' that fail at the provider on every event (R25-13).
    const from = getEmailFrom().trim();
    // A reminder needs no calendar file (the confirmation carried it) and no business addresses.
    const emailRecipients = buildEmailRecipients(clientData, team.staffData, team.ownerData, reminder ? null : biz)
        .filter(recipient => !own[recipient.role] && (!move || recipient.role === 'client'))
        .map(recipient => reminder ? { ...recipient, withIcs: false } : recipient);
    // Who must still belong to the team when a retry goes out; an address the business itself listed is not a person's.
    const person = (role: string): { recipient?: TeamRecipientAccess } => {
        const userId = role === 'staff' ? details.staff?.user_id : role === 'owner' ? biz?.owner_id : null;
        return userId ? { recipient: { userId, access: role === 'staff' ? 'staff' : 'manager' } } : {};
    };
    const businessAddresses = new Set(normalizeEmails(biz?.email_notify_to ?? []).map(address => address.toLowerCase()));
    const deliveries: PreparedDelivery[] = !from ? [] : emailRecipients.map(recipient => ({
        ...(businessAddresses.has(recipient.email) ? {} : person(recipient.role)), key: keyFor('email', recipient.email), channel: 'email',
        payload: buildBookingEmailPayload(recipient, details, type, { from, replyTo: team.ownerData.email ?? undefined }),
    }));
    for (const { role, data } of uniqueTelegramRecipients(clientData, staffData, ownerData)) {
        deliveries.push({ ...person(role), key: keyFor('telegram', String(data.telegramId)), channel: 'telegram', payload: {
            chat_id: data.telegramId, text: buildTelegramText(details, type, notificationLocale(data.locale), role === 'client' ? 'client' : 'team'), parse_mode: 'HTML', disable_web_page_preview: true,
            // «Отменить» and «Перенести» right under the reminder (docs/BOOKING_CANCELLATION.md).
            ...(reminder && role === 'client' ? { reply_markup: reminderKeyboard(booking.id, canMove(booking), notificationLocale(data.locale)) } : {}),
        } });
    }
    // WhatsApp only as an approved template (R25-07); without one for this type, no WhatsApp delivery.
    const templateName = bookingWhatsAppTemplateName(type);
    // Tariffs: the monthly WhatsApp allowance of the business (null = no limit, e.g. before launch).
    // When it is used up only the WhatsApp deliveries are left out; every other channel is planned.
    let whatsappLeft = templateName && biz?.id ? await readWhatsAppAllowance(admin, biz.id) : null;
    const phones = new Set<string>();
    // A moved booking reaches its master over WhatsApp only when the card has nothing else: no account, no e-mail.
    const onlyPhone = !!move && !details.staff?.user_id && !details.staff?.email;
    for (const [role, data] of [['client', clientData], ['staff', onlyPhone ? team.staffData : staffData], ['owner', ownerData]] as const) {
        if (!templateName) break;
        const phone = whatsappRecipientPhone(role, data)?.replace(/\D/g, '');
        if (!phone || phones.has(phone)) continue;
        if (whatsappLeft !== null && whatsappLeft <= 0) break;
        if (whatsappLeft !== null) whatsappLeft -= 1;
        phones.add(phone);
        deliveries.push({ ...person(role), key: keyFor('whatsapp', phone), channel: 'whatsapp',
            payload: buildBookingWhatsAppTemplatePayload(phone, details, type, templateName, notificationLocale(data.locale)) });
    }
    // Push to the app (owner decision 2026-11-25): the client for confirm, cancel and both reminders,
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
        Boolean(recipient.userId) && !(recipient.audience === 'team' && didIt(recipient.userId)));
    if (pushRecipients.length > 0) {
        const tokens = await listPushTokens(admin, pushRecipients.map(recipient => recipient.userId));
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
        }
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
