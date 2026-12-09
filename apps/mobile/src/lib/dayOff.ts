import type { DayOffBooking, DayOffOccupant } from '@shared-client/dayOff';
import { formatCalendarDayShort, formatVisitDate, formatVisitRange, formatVisitTime } from '@shared-client/visitFormat';

import type { Translate } from '../i18n';

/**
 * Shared helpers of the day-off screens (day-off CONTRACT §4–§6): the `{ ok, data }` envelope, the
 * refusal of a failed request and the texts both the master's and the manager's screens draw.
 */

export type DayOffEnvelope<T> = { ok?: boolean; data?: T; error?: string; message?: string };

/** A failed day-off request: HTTP status, the lower_snake `error` code, `details` and the server's text. */
export type DayOffFailure = {
    status: number | null;
    code: string | null;
    details: Record<string, unknown>;
    message: string | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** The refusal of a rejected request (ApiError carries the whole JSON body as `details`). */
export function dayOffFailure(error: unknown): DayOffFailure {
    const status = isRecord(error) && typeof error.status === 'number' ? error.status : null;
    const body = isRecord(error) && isRecord(error.details) ? error.details : {};
    return {
        status,
        code: typeof body.error === 'string' ? body.error : null,
        details: isRecord(body.details) ? body.details : {},
        message: typeof body.message === 'string' && body.message.trim() ? body.message : null,
    };
}

/**
 * Why the feature is not there for this viewer, or null: `unavailable` = the server has it off or does not
 * have it yet (503, an older server's 404), `disabled` = the business has not turned it on (403
 * day_off_disabled). Neither is a failure: the screens hide their entry or show a calm state.
 */
export function dayOffHiddenReason(error: unknown): 'unavailable' | 'disabled' | null {
    const failure = dayOffFailure(error);
    if (failure.status === 503 && failure.code !== 'day_off_busy') return 'unavailable';
    if (failure.status === 404 && failure.code !== 'not_found') return 'unavailable';
    if (failure.code === 'day_off_disabled') return 'disabled';
    return null;
}

/** Retry a read only when it may succeed: never for a hidden feature or a refusal. */
export function retryDayOffRead(failureCount: number, error: unknown): boolean {
    if (dayOffHiddenReason(error)) return false;
    const { status } = dayOffFailure(error);
    if (status !== null && status >= 400 && status < 500) return false;
    return failureCount < 2;
}

/** «Пт, 18 дек.» (ky «Жм, 18-декабрь», en «Fri, Dec 18») for a business day. */
export function dayOffDayLabel(date: string, t: Translate): string {
    return formatCalendarDayShort(date, t.locale) || date;
}

/** «15 дек.–21 дек.» for a week starting on `weekStart` (a Monday). */
export function dayOffWeekRange(weekStart: string, t: Translate): string {
    const end = addDaysYmd(weekStart, 6);
    const day = (ymd: string) => formatVisitDate(`${ymd}T12:00:00Z`, t.locale, 'UTC');
    return `${day(weekStart)}–${day(end)}`;
}

export function addDaysYmd(ymd: string, days: number): string {
    const date = new Date(`${ymd}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** «A», «A и B», «A, B и C» in the app language. */
export function joinNames(items: string[], conjunction: string): string {
    const list = items.filter(Boolean);
    if (list.length <= 1) return list[0] ?? '';
    return `${list.slice(0, -1).join(', ')} ${conjunction} ${list[list.length - 1]}`;
}

/** The date and time of an instant in the business zone: «22 дек.» and «10:00». */
export function dayOffInstant(iso: string, timeZone: string | null | undefined, t: Translate): { date: string; time: string } {
    return { date: formatVisitDate(iso, t.locale, timeZone), time: formatVisitTime(iso, timeZone) };
}

/**
 * Who takes a day, as a colleague sees it (SPEC §4.6): «Выбрал: Бека (филиал 2)», «Отсутствует: Айбек»
 * (never the reason), «Выходной по графику: Азамат». The branch is named only when the group has several.
 */
export function occupantText(occupant: DayOffOccupant, t: Translate, showBranch: boolean): string {
    const name = occupant.name;
    const branch = showBranch && occupant.branchName ? occupant.branchName : null;
    switch (occupant.kind) {
        case 'absence':
            return t('staffDaysOff.state.absence', { name });
        case 'fixed':
            return t('staffDaysOff.state.fixed', { name });
        case 'assigned':
            return branch ? t('staffDaysOff.state.assignedBranch', { name, branch }) : t('staffDaysOff.state.assigned', { name });
        default:
            return branch ? t('staffDaysOff.state.pickedBranch', { name, branch }) : t('staffDaysOff.state.picked', { name });
    }
}

/** Bookings of a DAY_OFF_HAS_BOOKINGS refusal (at most 20), defensively read. */
export function refusalBookings(details: Record<string, unknown>): DayOffBooking[] {
    const list = Array.isArray(details.bookings) ? details.bookings : [];
    return list.filter((item): item is DayOffBooking => isRecord(item) && typeof item.id === 'string' && typeof item.startAt === 'string');
}

/** Occupants of a DAY_OFF_TAKEN refusal. */
export function refusalOccupants(details: Record<string, unknown>): DayOffOccupant[] {
    const list = Array.isArray(details.occupants) ? details.occupants : [];
    return list.filter((item): item is DayOffOccupant => isRecord(item) && typeof item.name === 'string');
}

/** «10:00–11:00 · Стрижка · Айбек» for one booking of a refusal. */
export function refusalBookingLine(booking: DayOffBooking, timeZone: string | null | undefined): string {
    return [formatVisitRange(booking.startAt, booking.endAt, timeZone), booking.serviceName, booking.clientName]
        .filter((part): part is string => !!part && part.trim() !== '')
        .join(' · ');
}

/**
 * The app's text for a refused day-off write (the codes of CONTRACT §4; clients branch on `error`, never on
 * `message`). An unknown refusal falls back to the server's localized text, then to a generic one.
 */
export function dayOffErrorText(failure: DayOffFailure, t: Translate, timeZone: string | null | undefined): string {
    const { details } = failure;
    const num = (value: unknown) => (typeof value === 'number' ? value : Number(value) || 0);
    switch (failure.code) {
        case 'day_off_mode_fixed':
            return t('staffDaysOff.error.modeFixed');
        case 'day_off_past':
            return t('staffDaysOff.error.past');
        case 'day_off_frozen':
            return t('staffDaysOff.error.frozen');
        case 'day_off_not_open': {
            if (typeof details.opensAt !== 'string') return t('staffDaysOff.state.notOpen');
            return t('staffDaysOff.error.notOpen', dayOffInstant(details.opensAt, timeZone, t));
        }
        case 'day_off_not_working_day':
            return t('staffDaysOff.error.notWorkingDay');
        case 'day_off_quota':
            return t('staffDaysOff.error.quota', { used: num(details.used), quota: num(details.quota) });
        case 'day_off_taken':
            return t('staffDaysOff.error.taken');
        case 'day_off_stale':
            return t('staffDaysOff.error.stale');
        case 'day_off_busy':
            return t('staffDaysOff.error.busy');
        case 'not_found':
            return t('staffDaysOff.error.notFound');
        case 'day_off_disabled':
            return t('staffDaysOff.error.disabled');
        default:
            return failure.message ?? t('staffDaysOff.error.failed');
    }
}
