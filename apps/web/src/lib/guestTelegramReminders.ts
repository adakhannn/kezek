/**
 * Telegram reminders for a guest who booked without signing in (audit P10a, docs/api/BOOKING_AND_CATALOG.md).
 * The receipt asks for a link: a one-time token (24 random bytes, only its SHA-256 stored in
 * public.booking_guest_telegram) in t.me/<bot>?start=gr_<token>. The bot's webhook stores the private chat that
 * opened it; ParticipantDataService then gives the guest that chat as a verified Telegram, so the confirmation, the
 * reminders and a cancellation reach it. The booking id is the receipt's own capability: whoever can open the
 * receipt can ask for the link, as they can see the booking.
 */
import { createHash, randomBytes } from 'node:crypto';

import { startText } from '@/lib/bookingReply/bookings';
import { bookingReplyText } from '@/lib/bookingReply/messages';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import type { DbClient } from '@/lib/supabaseTypes';
import { sendTelegramBotMessage } from '@/lib/telegramBotApiService';

type Admin = Pick<DbClient, 'from'>;

/** A link is good for a day: a guest may open Telegram later. */
export const GUEST_TELEGRAM_LINK_TTL_MS = 24 * 60 * 60 * 1000;
const START = /^\/start(?:@[A-Za-z0-9_]+)?\s+gr_([A-Za-z0-9_-]{32})$/;

export function guestTokenHash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
}

function botUsername(): string {
    return (process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || 'kezek_auth_bot').replace(/^@/, '');
}

function localeOf(value: unknown): ReportsLocale {
    return value === 'ky' || value === 'en' ? value : 'ru';
}

type GuestBooking = { id: string; client_id: string | null; status: string; start_at: string; tz?: string | null };

/** Whether the booking is a guest's one that still lies ahead and is not cancelled. */
export function guestBookingOpen(booking: GuestBooking | null, now: number): booking is GuestBooking {
    return Boolean(booking && !booking.client_id && ['hold', 'confirmed'].includes(booking.status)
        && new Date(booking.start_at).getTime() > now);
}

export type GuestLinkResult = { ok: true; url: string; linked: boolean } | { ok: false; reason: 'not_found' | 'unavailable' };

/** A fresh link for the booking (an older one stops working); `linked` tells the page a chat is already there. */
export async function createGuestTelegramLink(admin: Admin, bookingId: string, now = Date.now()): Promise<GuestLinkResult> {
    const { data: booking, error } = await admin.from('bookings')
        .select('id, client_id, status, start_at').eq('id', bookingId).maybeSingle<GuestBooking>();
    if (error) throw error;
    if (!booking) return { ok: false, reason: 'not_found' };
    if (!guestBookingOpen(booking, now)) return { ok: false, reason: 'unavailable' };

    const token = randomBytes(24).toString('base64url');
    const { data: existing, error: readError } = await admin.from('booking_guest_telegram')
        .select('chat_id').eq('booking_id', bookingId).maybeSingle<{ chat_id: number | null }>();
    if (readError) throw readError;
    const { error: writeError } = await admin.from('booking_guest_telegram').upsert({
        booking_id: bookingId,
        token_hash: guestTokenHash(token),
        token_expires_at: new Date(now + GUEST_TELEGRAM_LINK_TTL_MS).toISOString(),
    }, { onConflict: 'booking_id' });
    if (writeError) throw writeError;
    return { ok: true, url: `https://t.me/${botUsername()}?start=gr_${token}`, linked: Boolean(existing?.chat_id) };
}

/** The chat a guest booking sends to, or null. */
export async function readGuestTelegramChat(admin: Admin, bookingId: string): Promise<number | null> {
    const { data, error } = await admin.from('booking_guest_telegram')
        .select('chat_id').eq('booking_id', bookingId).maybeSingle<{ chat_id: number | null }>();
    if (error) throw error;
    return data?.chat_id ?? null;
}

type StartUpdate = {
    message?: { text?: string; chat?: { id: number; type?: string }; from?: { id: number } };
};

/** `/start gr_<token>` from a private chat: remember the chat for that booking and say so. False for any other update. */
export async function handleGuestTelegramUpdate(admin: Admin, update: StartUpdate, now = Date.now()): Promise<boolean> {
    const message = update.message;
    const match = message?.text?.trim().match(START);
    if (!match || !message) return false;
    const actor = message.from;
    if (!actor || !Number.isSafeInteger(actor.id) || actor.id <= 0 || message.chat?.type !== 'private' || message.chat.id !== actor.id) return true;

    const { data: row, error } = await admin.from('booking_guest_telegram')
        .select('booking_id, token_expires_at').eq('token_hash', guestTokenHash(match[1]))
        .maybeSingle<{ booking_id: string; token_expires_at: string }>();
    if (error) throw error;
    const { data: booking, error: bookingError } = row
        ? await admin.from('bookings').select('id, client_id, status, start_at, client_locale, biz:businesses!bookings_biz_id_fkey(tz)')
            .eq('id', row.booking_id).maybeSingle<GuestBooking & { client_locale: string | null; biz: { tz: string | null } | null }>()
        : { data: null, error: null };
    if (bookingError) throw bookingError;
    const locale = localeOf(booking?.client_locale);

    if (!row || new Date(row.token_expires_at).getTime() <= now || !guestBookingOpen(booking, now)) {
        await sendTelegramBotMessage({ chatId: actor.id, text: bookingReplyText(locale, 'guestLinkExpired') });
        return true;
    }
    // The token works once: the stored hash is replaced, a copied link cannot move the reminders to another chat.
    const { error: linkError } = await admin.from('booking_guest_telegram').update({
        chat_id: actor.id,
        linked_at: new Date(now).toISOString(),
        token_hash: guestTokenHash(randomBytes(24).toString('base64url')),
        token_expires_at: new Date(now).toISOString(),
    }).eq('booking_id', row.booking_id);
    if (linkError) throw linkError;
    const when = startText(booking!.start_at, booking!.biz?.tz || 'Asia/Bishkek', locale);
    await sendTelegramBotMessage({ chatId: actor.id, text: bookingReplyText(locale, 'guestLinked', { when }) });
    return true;
}
