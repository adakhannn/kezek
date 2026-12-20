import { bookingReplyText } from './messages';

import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/**
 * «Отменить» / «Перенести» of a booking as Telegram buttons. `kb2:<step>:<booking without dashes>[:<argument>][:<language>]`, at most 64
 * bytes (Telegram's limit). The id proves nothing: every press is checked against the account that linked the Telegram.
 * Steps: c ask to cancel, y cancel, k keep, m days to move to (argument: days from today), d times of a day (yyyymmdd),
 * t ask to move to a time (yyyymmddhhmm), p move. The language is the one the button was written in: the answer keeps it.
 */
export const BOOKING_BUTTON_PREFIX = 'kb2:';
const PATTERN = /^kb2:([cykmdtp]):([0-9a-f]{32})(?::(\d{1,12}))?(?::(ru|ky|en))?$/;

export type BookingStep = 'c' | 'y' | 'k' | 'm' | 'd' | 't' | 'p';
export type InlineButton = { text: string; callback_data: string };

export const bookingButtonData = (step: BookingStep, bookingId: string, arg?: string | number | null, locale?: ReportsLocale) =>
    `${BOOKING_BUTTON_PREFIX}${step}:${bookingId.replace(/-/g, '').toLowerCase()}${arg === undefined || arg === null ? '' : `:${arg}`}${locale ? `:${locale}` : ''}`;

export function parseBookingButton(data: string): { step: BookingStep; bookingId: string; arg: string | null; locale: ReportsLocale | null } | null {
    const match = PATTERN.exec(data);
    if (!match) return null;
    return { step: match[1] as BookingStep, bookingId: match[2].replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), arg: match[3] ?? null, locale: (match[4] as ReportsLocale | undefined) ?? null };
}

/** The keyboard under a reminder. */
export function reminderKeyboard(bookingId: string, canMove: boolean, locale: ReportsLocale): { inline_keyboard: InlineButton[][] } {
    return { inline_keyboard: [
        ...(canMove ? [[{ text: bookingReplyText(locale, 'button.move'), callback_data: bookingButtonData('m', bookingId) }]] : []),
        [{ text: bookingReplyText(locale, 'button.cancel'), callback_data: bookingButtonData('c', bookingId) }],
    ] };
}
