import { randomUUID } from 'node:crypto';

import { BOOKING_HORIZON_DAYS } from '@core-domain/booking';
import { loadMoveSlots, type FreeSlot } from '@shared-client/slots';

import { canMove, describeBooking, readOwnBooking, startText, zoneOf, type ReplyBooking } from './bookings';
import { bookingButtonData, type BookingStep, type InlineButton } from './buttons';
import { bookingReplyText } from './messages';

import { addDays, localParts } from '@/lib/assistant/assistantBookingEngine';
import { bookingCancellationError } from '@/lib/bookingCancellationError';
import type { BookingOwner } from '@/lib/bookingChat/handler';
import { moveGuestBooking, rescheduleBooking } from '@/lib/bookingRescheduleService';
import { visitContacts } from '@/lib/businessContacts';
import { formatLocalizedDate } from '@/lib/kyDateFormat';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * One press of a button under a reminder → the message that answers it (docs/BOOKING_CANCELLATION.md, «Кнопки под
 * напоминанием»). Nothing is stored between the presses and nothing is trusted from the button: the booking is read again for
 * this account, the time is looked up again among the free ones, and the commands check everything once more in the database.
 */
export type StepReply = { text: string; keyboard: InlineButton[][]; outcome: string };
export type StepDeps = {
    admin: DbClient;
    origin: string;
    now?: () => number;
};

const WEEK = 7;
const MAX_DAYS = 8;
const MAX_WEEKS = 2;
/** More times than this in a day: only those half an hour apart. Telegram takes 100 buttons in all. */
const CROWDED = 16;
const MAX_TIMES = 92;
const chunk = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const digits = (value: string) => value.replace(/\D/g, '');

type Context = { deps: StepDeps; booking: ReplyBooking; owner: BookingOwner; locale: ReportsLocale; tz: string; now: number; today: string };

const loadSlots = ({ deps, booking, now }: Context, day: string) => loadMoveSlots(deps.admin, {
    id: booking.id, branchId: booking.branch_id, staffId: booking.staff_id,
    durationMin: Math.round((Date.parse(booking.end_at) - Date.parse(booking.start_at)) / 60_000),
}, day, new Date(now));

const dayName = (day: string, locale: ReportsLocale) =>
    formatLocalizedDate(new Date(`${day}T12:00:00Z`), locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }, 'en-GB');

/** The refusal that only the business can settle, with its phone. */
function refused({ booking, locale }: Pick<Context, 'booking' | 'locale'>, key: 'started' | 'notPossible'): StepReply {
    const { phone } = visitContacts(booking.biz, booking.branch);
    return { text: [bookingReplyText(locale, key), phone ? bookingReplyText(locale, 'phone', { phone }) : null].filter(Boolean).join('\n'), keyboard: [], outcome: key };
}

const keepRow = ({ booking, locale }: Context): InlineButton[] => [{ text: bookingReplyText(locale, 'button.keep'), callback_data: bookingButtonData('k', booking.id, null, locale) }];

async function days(ctx: Context, offset: number): Promise<StepReply> {
    const { booking, locale, today } = ctx;
    const open: string[] = [];
    let next = offset;
    for (let week = 0; week < MAX_WEEKS && open.length < MAX_DAYS && next <= BOOKING_HORIZON_DAYS; week += 1) {
        const dates = Array.from({ length: Math.min(WEEK, BOOKING_HORIZON_DAYS - next + 1) }, (_, i) => addDays(today, next + i));
        const found = await Promise.all(dates.map((day) => loadSlots(ctx, day)));
        let used = dates.length;
        for (const [index, day] of dates.entries()) {
            if (found[index].length === 0) continue;
            if (open.length === MAX_DAYS) { used = index; break; }
            open.push(day);
        }
        next += used;
    }
    const more = next <= BOOKING_HORIZON_DAYS;
    return {
        text: `${describeBooking(booking, locale)}\n\n${bookingReplyText(locale, open.length > 0 ? 'day' : more ? 'noDays' : 'noMoreDays')}`,
        keyboard: [
            ...chunk(open.map((day) => ({ text: dayName(day, locale), callback_data: bookingButtonData('d', booking.id, digits(day), locale) })), 2),
            ...(more ? [[{ text: bookingReplyText(locale, 'button.moreDays'), callback_data: bookingButtonData('m', booking.id, next, locale) }]] : []),
            keepRow(ctx),
        ],
        outcome: open.length > 0 ? 'days' : 'no_days',
    };
}

/** A day of quarter hours is too many buttons to read. */
function readable(slots: FreeSlot[]): FreeSlot[] {
    if (slots.length <= CROWDED) return slots;
    let last = -Infinity;
    return slots.filter(({ start_at: start }) => {
        const at = Date.parse(start);
        if (at - last < 30 * 60_000) return false;
        last = at;
        return true;
    }).slice(0, MAX_TIMES);
}

async function times(ctx: Context, day: string, taken = false): Promise<StepReply> {
    const { booking, locale, tz } = ctx;
    const slots = readable(await loadSlots(ctx, day));
    const back: InlineButton[] = [{ text: bookingReplyText(locale, 'button.otherDay'), callback_data: bookingButtonData('m', booking.id, 0, locale) }];
    const head = taken ? `${bookingReplyText(locale, 'taken')}\n\n` : '';
    const buttons = slots.map(({ start_at: start }) => {
        const { time } = localParts(start, tz);
        return { text: time, callback_data: bookingButtonData('t', booking.id, digits(day) + digits(time), locale) };
    });
    return {
        text: head + bookingReplyText(locale, slots.length > 0 ? 'time' : 'dayFull', { day: dayName(day, locale) }),
        keyboard: [...chunk(buttons, 4), back, keepRow(ctx)],
        outcome: taken ? 'time_taken' : slots.length > 0 ? 'times' : 'day_full',
    };
}

const dayOf = (arg: string | null) => {
    const match = /^(\d{4})(\d{2})(\d{2})/.exec(arg ?? '');
    const day = match ? `${match[1]}-${match[2]}-${match[3]}` : '';
    return day && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? day : null;
};

async function moveTo(ctx: Context, step: 't' | 'p', day: string, stamp: string): Promise<StepReply> {
    const { deps, booking, locale, tz, owner } = ctx;
    const local = (iso: string) => { const { date, time } = localParts(iso, tz); return digits(date) + digits(time); };
    // Pressed twice, or Telegram delivered the press again after its answer was lost: the booking is there already.
    const moved = (current: ReplyBooking): StepReply => ({ text: `${bookingReplyText(locale, 'moved')}\n\n${describeBooking(current, locale)}`, keyboard: [], outcome: 'moved' });
    if (local(booking.start_at) === stamp) return moved(booking);
    const slot = (await loadSlots(ctx, day)).find((item) => local(item.start_at) === stamp);
    if (!slot) return times(ctx, day, true);
    if (step === 't') {
        return {
            text: `${describeBooking(booking, locale)}\n\n${bookingReplyText(locale, 'askMove', { from: startText(booking.start_at, tz, locale), to: startText(slot.start_at, tz, locale) })}`,
            keyboard: [
                [{ text: bookingReplyText(locale, 'button.yesMove'), callback_data: bookingButtonData('p', booking.id, stamp, locale) }],
                [{ text: bookingReplyText(locale, 'button.otherTime'), callback_data: bookingButtonData('d', booking.id, digits(day), locale) }],
                keepRow(ctx),
            ],
            outcome: 'ask_move',
        };
    }
    const move = { bookingId: booking.id, startAt: slot.start_at };
    const result = 'accountId' in owner
        ? await rescheduleBooking(deps.admin, { requestId: randomUUID() }, move, owner.accountId)
        : await moveGuestBooking(deps.admin, { requestId: randomUUID() }, move, owner.guestHash);
    if (!(result instanceof Response)) return moved({ ...booking, start_at: result.startAt, end_at: result.endAt });
    if (result.status === 503) return { text: bookingReplyText(locale, 'failed'), keyboard: [[{ text: bookingReplyText(locale, 'button.yesMove'), callback_data: bookingButtonData('p', booking.id, stamp, locale) }], keepRow(ctx)], outcome: 'failed' };
    const { error } = await result.clone().json().catch(() => ({})) as { error?: string };
    if (error === 'booking_slot_unavailable' || error === 'validation') return times(ctx, day, true);
    return refused(ctx, error === 'booking_already_started' ? 'started' : 'notPossible');
}

async function cancel(ctx: Context): Promise<StepReply> {
    const { deps, booking, locale, owner } = ctx;
    const { error } = 'accountId' in owner
        ? await deps.admin.rpc('cancel_booking_by_client', { p_booking_id: booking.id, p_actor_id: owner.accountId })
        : await deps.admin.rpc('cancel_booking_by_chat_guest', { p_booking_id: booking.id, p_phone_hash: owner.guestHash });
    if (error) {
        const failure = bookingCancellationError(error);
        if (!failure) throw error;
        return refused(ctx, failure.error === 'booking_already_started' ? 'started' : 'notPossible');
    }
    const again = booking.biz?.slug ? `\n\n${bookingReplyText(locale, 'bookAgain', { link: `${deps.origin}/b/${booking.biz.slug}` })}` : '';
    return { text: `${bookingReplyText(locale, 'cancelled')}\n\n${describeBooking(booking, locale)}${again}`, keyboard: [], outcome: 'cancelled' };
}

export async function runBookingStep(deps: StepDeps, owner: BookingOwner | null, press: { step: BookingStep; bookingId: string; arg: string | null }, locale: ReportsLocale): Promise<StepReply> {
    const booking = owner ? await readOwnBooking(deps.admin, owner, press.bookingId) : null;
    if (!booking || !owner) return { text: bookingReplyText(locale, 'notFound'), keyboard: [], outcome: 'not_found' };
    const now = (deps.now ?? Date.now)();
    const tz = zoneOf(booking);
    const ctx: Context = { deps, booking, owner, locale, tz, now, today: localParts(new Date(now).toISOString(), tz).date };
    if (booking.status === 'cancelled') return { text: bookingReplyText(locale, 'already'), keyboard: [], outcome: 'already' };
    if (!['hold', 'confirmed'].includes(booking.status)) return refused(ctx, 'notPossible');
    // A place in the live queue has not begun when its time comes: the client may leave it until the master starts (cancel_booking_by_client).
    if (Date.parse(booking.start_at) <= now && booking.source !== 'walk_in') return refused(ctx, 'started');

    switch (press.step) {
        case 'k': return { text: `${bookingReplyText(locale, 'kept')}\n\n${describeBooking(booking, locale)}`, keyboard: [], outcome: 'kept' };
        case 'y': return cancel(ctx);
        case 'c': return {
            text: `${bookingReplyText(locale, 'askCancel')}\n\n${describeBooking(booking, locale)}`,
            keyboard: [
                [{ text: bookingReplyText(locale, 'button.yesCancel'), callback_data: bookingButtonData('y', booking.id, null, locale) }],
                ...(canMove(booking) ? [[{ text: bookingReplyText(locale, 'button.move'), callback_data: bookingButtonData('m', booking.id, 0, locale) }]] : []),
                keepRow(ctx),
            ],
            outcome: 'ask_cancel',
        };
        default: break;
    }
    if (!canMove(booking)) return refused(ctx, 'notPossible');
    if (press.step === 'm') return days(ctx, Math.min(Number(press.arg ?? 0), BOOKING_HORIZON_DAYS));
    const day = dayOf(press.arg);
    if (!day || day < ctx.today || day > addDays(ctx.today, BOOKING_HORIZON_DAYS)) return days(ctx, 0);
    if (press.step === 'd' || press.arg?.length !== 12) return times(ctx, day);
    return moveTo(ctx, press.step as 't' | 'p', day, press.arg);
}
