import { enGB, ru } from 'date-fns/locale';
import { formatInTimeZone } from 'date-fns-tz';

import { bookingCountForm } from '@/lib/bookingCountForm';
import { KY_MONTHS, KY_WEEKDAYS_SHORT } from '@/lib/kyDateFormat';
import { toLabel } from '@/lib/time';

export type FlowLocale = 'ru' | 'ky' | 'en';
type T = (key: string, fallback?: string) => string;

/** A booking day (YYYY-MM-DD, already a business date) as an instant that formats as that day in UTC. */
function noonOf(day: string): Date {
    return new Date(`${day}T12:00:00Z`);
}

export type DayParts = {
    /** «Пн», «Дш», «Mon». */
    weekday: string;
    day: number;
    /** «7 декабря», «7-декабрь», «7 December». */
    dayMonth: string;
};

/** The parts of a day chip and the when line (Kyrgyz without Intl, as kyDateFormat). */
export function dayParts(day: string, locale: FlowLocale): DayParts {
    const date = noonOf(day);
    const number = Number(formatInTimeZone(date, 'UTC', 'd'));
    if (locale === 'ky') {
        const isoWeekday = Number(formatInTimeZone(date, 'UTC', 'i'));
        const month = KY_MONTHS[Number(formatInTimeZone(date, 'UTC', 'M')) - 1];
        return { weekday: KY_WEEKDAYS_SHORT[isoWeekday - 1], day: number, dayMonth: `${number}-${month}` };
    }
    const dateLocale = locale === 'en' ? enGB : ru;
    const weekday = formatInTimeZone(date, 'UTC', locale === 'en' ? 'EEE' : 'EEEEEE', { locale: dateLocale });
    return {
        weekday: weekday.charAt(0).toUpperCase() + weekday.slice(1),
        day: number,
        dayMonth: formatInTimeZone(date, 'UTC', 'd MMMM', { locale: dateLocale }),
    };
}

/** The month under a day chip: «дек.», «дек.», «Dec» (a short name is kept whole: «май»). */
export function shortMonth(day: string, locale: FlowLocale): string {
    const date = noonOf(day);
    if (locale === 'en') return formatInTimeZone(date, 'UTC', 'MMM', { locale: enGB });
    const name = locale === 'ky'
        ? KY_MONTHS[Number(formatInTimeZone(date, 'UTC', 'M')) - 1]
        : formatInTimeZone(date, 'UTC', 'LLLL', { locale: ru });
    return name.length <= 4 ? name : `${name.slice(0, 3)}.`;
}

/** «Пн, 7 декабря». */
export function dayName(day: string, locale: FlowLocale): string {
    const parts = dayParts(day, locale);
    return `${parts.weekday}, ${parts.dayMonth}`;
}

/** «Пн, 7 декабря • 15:00–16:00», times in the business zone. */
export function whenLine(day: string, startAt: string, endAt: string | null, timezone: string, locale: FlowLocale): string {
    const start = toLabel(new Date(startAt), timezone);
    const end = endAt ? toLabel(new Date(endAt), timezone) : null;
    return `${dayName(day, locale)} • ${end ? `${start}–${end}` : start}`;
}

/** «90 мин»: visit lengths read in minutes, as on the salon page and in the app (§4.4). */
export function durationLabel(totalMin: number, t: T): string {
    return t('booking.duration.minutesValue', '{minutes} мин').replace('{minutes}', String(totalMin));
}

/** «300 сом», «300–500 сом», or null without a price. */
export function priceLabel(from: number | null | undefined, to: number | null | undefined, t: T): string | null {
    const low = typeof from === 'number' && from > 0 ? from : null;
    const high = typeof to === 'number' && to > 0 ? to : null;
    if (low == null && high == null) return null;
    const value = low != null && high != null && high !== low ? `${low}–${high}` : String(low ?? high);
    return t('booking.price.value', '{price} сом').replace('{price}', value);
}

/** «2 услуги · 90 мин · 600 сом». */
export function servicesSummary(count: number, totalMin: number, priceFrom: number, priceTo: number, t: T, locale: FlowLocale): string {
    const services = t(`booking.flow.services.${bookingCountForm(count, locale)}`, '{count}').replace('{count}', String(count));
    return [services, durationLabel(totalMin, t), priceLabel(priceFrom, priceTo, t)].filter(Boolean).join(' · ');
}
