/*
 * Pure rules of the C time step «Время» (direction C §3.6, §5.3): which slots the grid shows, which
 * day the ribbon opens on, what each day chip says, the month caption, the day heading and the strip
 * built from the live slots. No React here, so every rule has a unit test.
 */

import { format } from 'date-fns';
import { enUS, ru as ruLocale } from 'date-fns/locale';
import {
    AVAILABILITY_DEFAULT_WINDOW,
    AVAILABILITY_LOOKAHEAD_DAYS,
    buildAvailabilityMask,
    formatClockMinutes,
    localDayAndMinutes,
    parseClockMinutes,
    type AvailabilityWindow,
} from '@shared-client/availability';
import type { ClosedDay } from '@shared-client/branchClosures';

import type { DayStripItem } from '../../components/ui/DayStrip';
import { translatePlural, type Locale, type Translate } from '../../i18n';
import { KY_MONTHS, KY_WEEKDAYS } from '../../i18n/kyDate';
import { formatBookingDateLabel } from './bookingFormat';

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

/**
 * «Любой мастер» shows one button per time — the first master free then, as the website's
 * `slotsForGrid`; the assigned master is named in the summary bar. A chosen master's list is as is.
 * `slots` must be sorted by start (the slot hook sorts them).
 */
export function slotsForGrid<T extends { start_at: string }>(slots: readonly T[], anyMaster: boolean): T[] {
    if (!anyMaster) return [...slots];
    const seen = new Set<number>();
    return slots.filter((slot) => {
        const time = Date.parse(slot.start_at);
        if (seen.has(time)) return false;
        seen.add(time);
        return true;
    });
}

/** Whether S says the day has free time. Unknown days (no answer) are not "open". */
function isOpen(counts: DayCounts, day: string): boolean {
    return counts.get(day)?.state === 'open';
}

/**
 * The day the ribbon should stand on once the counts are known (direction §3.6): the carried day when
 * it has free time, else the first day with count > 0; with nothing free in 14 days the carried day
 * (or today) stays, so the step can say so. Null = keep the current choice.
 */
export function openingDay(dates: readonly string[], selected: string | null | undefined, counts: DayCounts): string | null {
    if (selected && dates.includes(selected) && isOpen(counts, selected)) return null;
    const first = dates.find((day) => isOpen(counts, day));
    if (first) return first === selected ? null : first;
    if (selected && dates.includes(selected)) return null;
    return dates[0] ?? null;
}

/** «Ближайшее: …» on an empty day: the first ribbon day after `from` with count > 0. */
export function nextOpenDay(dates: readonly string[], from: string, counts: DayCounts): string | null {
    return dates.find((day) => day > from && isOpen(counts, day)) ?? null;
}

/** True when S answered for every day and none has free time: «На 2 недели вперёд мест нет». */
export function nothingInRibbon(dates: readonly string[], counts: DayCounts | null): boolean {
    if (!counts || counts.size === 0) return false;
    return dates.every((day) => counts.has(day) && !isOpen(counts, day));
}

function capitalize(text: string): string {
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function noon(day: string): Date {
    return new Date(`${day}T12:00:00`);
}

/** The month name on its own: «Декабрь», «Декабрь» (ky), «December». */
function monthName(day: string, locale: Locale): string {
    const date = noon(day);
    if (locale === 'ky') return capitalize(KY_MONTHS[date.getMonth()] ?? '');
    if (locale === 'en') return format(date, 'MMMM', { locale: enUS });
    return capitalize(format(date, 'LLLL', { locale: ruLocale }));
}

/** The caption above the ribbon: «Декабрь» or «Декабрь – январь» (no month inside the chips). */
export function monthCaption(dates: readonly string[], locale: Locale): string {
    if (dates.length === 0) return '';
    const first = monthName(dates[0], locale);
    const last = monthName(dates[dates.length - 1], locale);
    // «Декабрь – январь»: the second month in lower case, except in English.
    return first === last ? first : `${first} – ${locale === 'en' ? last : last.toLowerCase()}`;
}

/** The day heading: «Среда, 9 декабря», «Шаршемби, 9-декабрь», «Wednesday, December 9». */
export function dayHeading(day: string, locale: Locale): string {
    const date = noon(day);
    const { dayMonth } = formatBookingDateLabel(day, locale);
    if (locale === 'ky') {
        const iso = Number(format(date, 'i'));
        return `${capitalize(KY_WEEKDAYS[iso - 1] ?? '')}, ${dayMonth}`;
    }
    if (locale === 'en') return `${format(date, 'EEEE', { locale: enUS })}, ${dayMonth}`;
    return `${capitalize(format(date, 'EEEE', { locale: ruLocale }))}, ${dayMonth}`;
}

/** A visit length on a chip: «45 мин», «1 ч», «1 ч 40 мин». */
export function durationText(minutes: number, t: Translate): string {
    if (minutes < 60) return t('booking.duration.minutes', { minutes });
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? t('booking.chips.hours', { hours }) : t('booking.chips.hoursMinutes', { hours, minutes: rest });
}

type DayItemsInput = {
    dates: readonly string[];
    today: string;
    locale: Locale;
    t: Translate;
    /** S4 answer; null while loading or after a failure. */
    counts: DayCounts | null;
    countsLoading: boolean;
    /** Without counts: the days nobody works (the work-schedule fallback of the old step). */
    isDayOff: (day: string) => boolean;
    /** The chosen day's live count (the shown buttons) once its slots loaded; it wins over S. */
    live: { day: string; count: number } | null;
};

/**
 * The ribbon chips (direction §3.6): weekday, number and the count bar. With S counts a day off or a
 * fully booked day is struck through and disabled; while counts load the bars are skeletons; after a
 * failure there are no bars and days are offered by the work schedule (counts are an enhancement).
 */
export function dayStripItems({ dates, today, locale, t, counts, countsLoading, isDayOff, live }: DayItemsInput): DayStripItem[] {
    return dates.map((day) => {
        const label = formatBookingDateLabel(day, locale);
        const name = [day === today ? t('booking.step4.today') : null, label.weekday, label.dayMonth].filter(Boolean).join(', ');
        const entry = counts?.get(day);
        const liveCount = live && live.day === day ? live.count : null;
        if (entry) {
            const available = entry.state === 'open' || liveCount !== null && liveCount > 0;
            const count = liveCount ?? entry.count;
            return {
                key: day,
                weekday: label.weekday,
                day: String(label.day),
                available,
                count: available ? count : undefined,
                accessibilityLabel: available
                    ? translatePlural(t, 'booking.time.dayFree', count, { day: name })
                    : entry.closure
                        ? t('branchClosed.day', { day: name })
                        : entry.state === 'off'
                        ? t('booking.time.dayOff', { day: name })
                        : t('booking.time.dayUnavailable', { day: name }),
            };
        }
        const available = !isDayOff(day);
        const count = liveCount ?? (countsLoading ? null : undefined);
        return {
            key: day,
            weekday: label.weekday,
            day: String(label.day),
            available,
            count: available ? count : undefined,
            accessibilityLabel: !available
                ? t('booking.time.dayOff', { day: name })
                : liveCount !== null
                    ? translatePlural(t, 'booking.time.dayFree', liveCount, { day: name })
                    : name,
        };
    });
}

/**
 * The big strip of the chosen day from the live slots (the same S2 helper package S uses): window =
 * S's window for that day, else 09:00–21:00, widened to whole hours that hold the first and last start.
 */
export function liveStrip(
    startsUtc: readonly string[],
    window: AvailabilityWindow | null | undefined,
    day: string,
    tz: string,
    today: string,
    now: Date = new Date(),
): { windowStart: number; cells: boolean[]; nowMinutes: number | null } | null {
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
    const mask = buildAvailabilityMask(startsUtc, { start: formatClockMinutes(start), end: formatClockMinutes(end) }, day, tz);
    if (!mask) return null;
    const local = day === today ? localDayAndMinutes(now, tz) : null;
    return {
        windowStart: start,
        cells: Array.from(mask, (char) => char === '1'),
        nowMinutes: local && local.day === day ? local.minutes : null,
    };
}


/**
 * «Позвонить в салон» under «На 2 недели вперёд мест нет» with «Любой мастер» (the website's W4 rule,
 * apps/web/src/app/b/[slug]/view.tsx): the branch phone, else the business contact phone, else its
 * first public phone; a tel: link with digits and + only. null = no button.
 */
export function salonCallHref(
    business: { contact_phone?: string | null; phones?: readonly string[] | null } | null | undefined,
    branch: { contact_phone?: string | null } | null | undefined,
): string | null {
    const phone = branch?.contact_phone || business?.contact_phone || business?.phones?.[0] || null;
    const digits = phone ? phone.replace(/[^\d+]/g, '') : '';
    return digits ? `tel:${digits}` : null;
}
