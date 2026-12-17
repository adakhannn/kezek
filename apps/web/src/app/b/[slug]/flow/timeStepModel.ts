/**
 * Pure rules of the time step «Время» of direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §3.6, §5.3):
 * the day counts of package S4, which day the ribbon opens on, what each day chip says, the month
 * caption, the day heading, the strip built from the live slots and the links back to the salon page.
 * The same rules as the app (apps/mobile/src/screens/booking/timeStepModel.ts), so «Время» reads the same
 * on the site and in the app. No React here.
 */
import {
    AVAILABILITY_DEFAULT_WINDOW,
    AVAILABILITY_LOOKAHEAD_DAYS,
    buildAvailabilityMask,
    formatClockMinutes,
    localDayAndMinutes,
    nowTickPosition,
    parseClockMinutes,
    type AvailabilityWindow,
} from '@shared-client/availability';
import { readClosedDay, type ClosedDay } from '@shared-client/branchClosures';
import { enGB, ru } from 'date-fns/locale';
import { formatInTimeZone } from 'date-fns-tz';

import { dayParts, type FlowLocale } from './bookingFormat';

import type { DayStripDay } from '@/components/ui/DayStrip';
import { bookingCountForm } from '@/lib/bookingCountForm';
import { KY_MONTHS, KY_WEEKDAYS } from '@/lib/kyDateFormat';

type T = (key: string, fallback?: string) => string;

/** The ribbon shows today and the next 13 days (package S looks no further). */
export const TIME_STEP_DAYS = AVAILABILITY_LOOKAHEAD_DAYS;

/** One day of `GET /api/public/availability/days` (package S4). */
export type DayCount = {
    state: 'open' | 'full' | 'off';
    count: number;
    window: AvailabilityWindow | null;
    /** The branch is closed for this day (state 'off'): until when and the salon's words. */
    closure?: ClosedDay;
};

export type DayCounts = ReadonlyMap<string, DayCount>;

export type DayCountsInput = {
    branchId: string;
    serviceIds: readonly string[];
    /** A master's id; null = «Любой мастер». */
    staffId: string | null;
    /** The first day, YYYY-MM-DD in the business zone (today). */
    from: string;
    days: number;
};

/** The S4 request; services sorted, so the same choice in another order is one CDN key. */
export function dayCountsUrl({ branchId, serviceIds, staffId, from, days }: DayCountsInput): string {
    const params = new URLSearchParams();
    params.set('branch', branchId);
    for (const id of [...serviceIds].sort()) params.append('service', id);
    if (staffId) params.set('staff', staffId);
    params.set('from', from);
    params.set('days', String(days));
    return `/api/public/availability/days?${params.toString()}`;
}

const STATES = new Set(['open', 'full', 'off']);

/** The answer as a map by day; malformed days are left out (the ribbon treats them as unknown). */
export function parseDayCounts(payload: unknown): Map<string, DayCount> {
    const envelope = payload as { ok?: boolean; data?: { days?: unknown } } | null;
    const days = envelope && typeof envelope === 'object' && envelope.data && typeof envelope.data === 'object'
        ? (envelope.data as { days?: unknown }).days
        : undefined;
    if (!Array.isArray(days)) throw new Error('Day counts unavailable');
    const result = new Map<string, DayCount>();
    for (const item of days as Array<{ day?: unknown; state?: unknown; count?: unknown; window?: unknown; closure?: unknown }>) {
        if (typeof item?.day !== 'string' || typeof item.state !== 'string' || !STATES.has(item.state)) continue;
        const window = item.window as { start?: unknown; end?: unknown } | null | undefined;
        const closure = item.state === 'off' ? readClosedDay(item.closure) : null;
        result.set(item.day, {
            state: item.state as DayCount['state'],
            count: typeof item.count === 'number' && item.count > 0 ? item.count : 0,
            window: window && typeof window.start === 'string' && typeof window.end === 'string'
                ? { start: window.start, end: window.end }
                : null,
            ...(closure ? { closure } : {}),
        });
    }
    return result;
}

/** «Любой мастер» shows one button per time (the first master free then); a chosen master's list is as is. */
export function slotsForGrid<S extends { start_at: string }>(slots: readonly S[], anyMaster: boolean): S[] {
    if (!anyMaster) return [...slots];
    const seen = new Set<number>();
    return slots.filter((slot) => {
        const time = Date.parse(slot.start_at);
        if (seen.has(time)) return false;
        seen.add(time);
        return true;
    });
}

function isOpen(counts: DayCounts, day: string): boolean {
    return counts.get(day)?.state === 'open';
}

/**
 * The day the ribbon should stand on once the counts are known (direction §3.6): the carried day when it
 * has free time, else the first day with count > 0; with nothing free in 14 days the carried day (or
 * today) stays, so the step can say so. Null = keep the current choice.
 */
export function openingDay(dates: readonly string[], selected: string | null | undefined, counts: DayCounts): string | null {
    if (selected && dates.includes(selected) && isOpen(counts, selected)) return null;
    const first = dates.find((day) => isOpen(counts, day));
    if (first) return first === selected ? null : first;
    if (selected && dates.includes(selected)) return null;
    return dates[0] ?? null;
}

/** «Ближайшее: …» on an empty day: the first ribbon day after `from` with free time, else any other. */
export function nearestOpenDay(dates: readonly string[], from: string, counts: DayCounts): string | null {
    return dates.find((day) => day > from && isOpen(counts, day))
        ?? dates.find((day) => day !== from && isOpen(counts, day))
        ?? null;
}

/** True when S answered for every day and none has free time: «На 2 недели вперёд мест нет». */
export function nothingInRibbon(dates: readonly string[], counts: DayCounts | null): boolean {
    if (!counts || counts.size === 0) return false;
    return dates.every((day) => counts.has(day) && !isOpen(counts, day));
}

function capitalize(text: string): string {
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function noonOf(day: string): Date {
    return new Date(`${day}T12:00:00Z`);
}

/** The month on its own: «Декабрь», «Декабрь» (ky), «December». */
function monthName(day: string, locale: FlowLocale): string {
    const date = noonOf(day);
    if (locale === 'ky') return capitalize(KY_MONTHS[Number(formatInTimeZone(date, 'UTC', 'M')) - 1] ?? '');
    if (locale === 'en') return formatInTimeZone(date, 'UTC', 'MMMM', { locale: enGB });
    return capitalize(formatInTimeZone(date, 'UTC', 'LLLL', { locale: ru }));
}

/** The caption above the ribbon: «Декабрь» or «Декабрь – январь» (no month inside the chips). */
export function monthCaption(dates: readonly string[], locale: FlowLocale): string {
    if (dates.length === 0) return '';
    const first = monthName(dates[0], locale);
    const last = monthName(dates[dates.length - 1], locale);
    return first === last ? first : `${first} – ${locale === 'en' ? last : last.toLowerCase()}`;
}

const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

/** The day heading: «Среда, 9 декабря», «Шаршемби, 9-декабрь», «Wednesday, December 9». */
export function dayHeading(day: string, locale: FlowLocale): string {
    const date = noonOf(day);
    const { dayMonth, day: number } = dayParts(day, locale);
    if (locale === 'ky') {
        const iso = Number(formatInTimeZone(date, 'UTC', 'i'));
        return `${capitalize(KY_WEEKDAYS[iso - 1] ?? '')}, ${dayMonth}`;
    }
    if (locale === 'en') {
        // The owner's English date order: month first (as «Fri, Dec 11» on home).
        const month = EN_MONTHS[Number(formatInTimeZone(date, 'UTC', 'M')) - 1];
        return `${formatInTimeZone(date, 'UTC', 'EEEE', { locale: enGB })}, ${month} ${number}`;
    }
    return `${capitalize(formatInTimeZone(date, 'UTC', 'EEEE', { locale: ru }))}, ${dayMonth}`;
}

/** A visit length on a chip: «45 мин», «1 ч», «1 ч 40 мин». */
export function durationText(minutes: number, t: T): string {
    if (minutes < 60) return t('booking.duration.minutesValue', '{minutes} мин').replace('{minutes}', String(minutes));
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0
        ? t('booking.chips.hours', '{hours} ч').replace('{hours}', String(hours))
        : t('booking.chips.hoursMinutes', '{hours} ч {minutes} мин').replace('{hours}', String(hours)).replace('{minutes}', String(rest));
}

/** «12 окон», «1 окно» (ky «12 бош орун», en «12 free times»). */
export function freeCountText(count: number, locale: FlowLocale, t: T): string {
    return t(`booking.time.freeCount.${bookingCountForm(count, locale)}`, '{count}').replace('{count}', String(count));
}

type DayItemsInput = {
    dates: readonly string[];
    today: string;
    locale: FlowLocale;
    t: T;
    /** S4 answer; null while loading or after a failure. */
    counts: DayCounts | null;
    /** Without counts: the days nobody works (the work-schedule fallback of the old step). */
    isDayOff: (day: string) => boolean;
    /** The chosen day's live count (the shown buttons) once its slots loaded; it wins over S. */
    live: { day: string; count: number } | null;
};

/**
 * The ribbon chips (direction §3.6): weekday, number and the count bar. With S counts a day off or a
 * fully booked day is struck through and disabled; without counts there are no bars and days are
 * offered by the work schedule (counts are an enhancement, never a gate).
 */
export function dayStripItems({ dates, today, locale, t, counts, isDayOff, live }: DayItemsInput): DayStripDay[] {
    return dates.map((day) => {
        const parts = dayParts(day, locale);
        const name = [day === today ? t('booking.time.today', 'Сегодня') : null, parts.weekday, parts.dayMonth].filter(Boolean).join(', ');
        const liveCount = live && live.day === day ? live.count : null;
        const freeLabel = (count: number) => t(`booking.time.dayFree.${bookingCountForm(count, locale)}`, '{day}')
            .replace('{day}', name)
            .replace('{count}', String(count));
        const entry = counts?.get(day);
        if (entry) {
            const available = entry.state === 'open' || (liveCount !== null && liveCount > 0);
            const count = liveCount ?? entry.count;
            return {
                key: day,
                weekday: parts.weekday,
                day: String(parts.day),
                disabled: !available,
                count: available ? count : undefined,
                ariaLabel: available
                    ? freeLabel(count)
                    : entry.closure
                        ? t('branchClosed.day').replace('{day}', name)
                        : entry.state === 'off'
                        ? t('booking.time.dayOff', '{day}, выходной').replace('{day}', name)
                        : t('booking.time.dayUnavailable', '{day}, нет свободного времени').replace('{day}', name),
            };
        }
        const off = isDayOff(day);
        return {
            key: day,
            weekday: parts.weekday,
            day: String(parts.day),
            disabled: off,
            count: off ? undefined : liveCount ?? undefined,
            ariaLabel: off
                ? t('booking.time.dayOff', '{day}, выходной').replace('{day}', name)
                : liveCount !== null ? freeLabel(liveCount) : name,
        };
    });
}

export type LiveStrip = { mask: string; window: AvailabilityWindow; nowPosition: number | null };

/**
 * The big strip of the chosen day from the live slots (the S2 helper package S uses): window = S's window
 * for that day, else 09:00–21:00, widened to whole hours that hold the first and the last start.
 */
export function liveStrip(
    startsUtc: readonly string[],
    window: AvailabilityWindow | null | undefined,
    day: string,
    tz: string,
    now: Date = new Date(),
): LiveStrip | null {
    const base = window ?? AVAILABILITY_DEFAULT_WINDOW;
    let start = parseClockMinutes(base.start);
    let end = parseClockMinutes(base.end);
    if (start === null || end === null || end <= start) return null;
    for (const value of startsUtc) {
        const local = localDayAndMinutes(value, tz);
        if (!local || local.day !== day) continue;
        start = Math.min(start, Math.floor(local.minutes / 60) * 60);
        end = Math.max(end, Math.min(24 * 60, Math.floor(local.minutes / 60) * 60 + 60));
    }
    const stripWindow = { start: formatClockMinutes(start), end: formatClockMinutes(end) };
    const mask = buildAvailabilityMask(startsUtc, stripWindow, day, tz);
    if (!mask) return null;
    return { mask, window: stripWindow, nowPosition: nowTickPosition(stripWindow, day, tz, now) };
}

// ---------- the salon page (services chip, «Изменить» on Услуга, the back button) ----------

/**
 * The salon page with the flow's choice preticked (direction §4.2): branch, services, the master (none
 * for «Любой мастер»), the day as `d`. Without services it is the plain salon link with `#services`.
 */
export function salonPageHref({ slug, branchId, serviceIds, staffId, day }: {
    slug: string;
    branchId: string | null;
    serviceIds: readonly string[];
    staffId: string | null;
    day?: string | null;
}): string {
    const params = new URLSearchParams();
    if (branchId) params.set('branch', branchId);
    for (const id of serviceIds) params.append('service', id);
    if (staffId && staffId !== 'any') params.set('staff', staffId);
    if (day && serviceIds.length > 0) params.set('d', day);
    const query = params.toString();
    return `/b/${encodeURIComponent(slug)}${query ? `?${query}` : ''}${serviceIds.length === 0 ? '#services' : ''}`;
}
