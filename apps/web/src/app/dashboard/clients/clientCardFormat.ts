import { formatVisitDate, formatVisitTime, VISIT_DATE_TIME_SEPARATOR, type VisitLocale } from '@shared-client/visitFormat';

import { bookingCountForm } from '@/lib/bookingCountForm';
import { formatMoney } from '@/lib/finance/financeFormat';

type Translate = (key: string, fallback?: string) => string;

/** «27 нояб. • 19:00» in the business time zone. */
export function formatClientVisitMoment(startAt: string, locale: VisitLocale, timeZone: string, now?: Date): string {
    return `${formatVisitDate(startAt, locale, timeZone, now)}${VISIT_DATE_TIME_SEPARATOR}${formatVisitTime(startAt, timeZone)}`;
}

/** «27 нояб.» of an instant in the business time zone (first and last visits). */
export function formatClientDay(value: string, locale: VisitLocale, timeZone: string, now?: Date): string {
    return formatVisitDate(value, locale, timeZone, now);
}

/** A calendar day «YYYY-MM-DD» (a package's last day) as «27 нояб.». */
export function formatClientCalendarDay(day: string, locale: VisitLocale, now?: Date): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
    return formatVisitDate(`${day}T12:00:00Z`, locale, 'UTC', now);
}

/** «5 визитов» / «5 келүү» / «5 visits». */
export function formatVisitCount(count: number, locale: VisitLocale, t: Translate): string {
    return t(`clients.visits.${bookingCountForm(count, locale)}`, '{count}').replace('{count}', String(count));
}

/** «1 200 сом»; `—` when there is no amount (a booking without a shift line). */
export function formatClientMoney(value: number | null | undefined, locale: VisitLocale, t: Translate): string {
    if (value === null || value === undefined) return '—';
    return formatMoney(value, locale, (key, fallback) => t(key, fallback));
}

/** The digits for a wa.me link, or null. */
export function whatsAppHref(phone: string | null | undefined): string | null {
    const digits = (phone ?? '').replace(/\D/g, '');
    return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}
