import { format } from 'date-fns';
import { enUS, ru as ruLocale } from 'date-fns/locale';

import { formatDateLabel as formatDateLabelShared, formatTimeSlot, type PriceRange } from '@shared-client/formatters';
import type { Locale, Translate } from '../../i18n';
import { kyMonthName, kyWeekdayShort } from '../../i18n/kyDate';

export type BookingDateLabel = {
    day: number;
    month: string;
    weekday: string;
    /** Day and month together: "23 ноября", "23-ноябрь", "November 23". */
    dayMonth: string;
};

/**
 * A YYYY-MM-DD booking day in the app language. Russian keeps the shared formatter; Kyrgyz is
 * built without Intl (see i18n/kyDate.ts); English uses date-fns.
 */
export function formatBookingDateLabel(dateString: string, locale: Locale): BookingDateLabel {
    const date = new Date(`${dateString}T12:00:00`);

    if (locale === 'ky') {
        const day = date.getDate();
        const month = kyMonthName(date.getMonth() + 1);
        return { day, month, weekday: kyWeekdayShort(Number(format(date, 'i'))), dayMonth: `${day}-${month}` };
    }

    if (locale === 'en') {
        const day = date.getDate();
        const month = format(date, 'MMMM', { locale: enUS });
        return { day, month, weekday: format(date, 'EEE', { locale: enUS }), dayMonth: `${month} ${day}` };
    }

    const { day } = formatDateLabelShared(dateString, 'ru-RU');
    // The chip stacks the month under the day number, so it reads "27 ноября": genitive, as in dayMonth.
    const month = format(date, 'MMMM', { locale: ruLocale });
    const weekday = date.toLocaleDateString('ru-RU', { weekday: 'short' });
    return {
        day,
        month,
        weekday: weekday.charAt(0).toUpperCase() + weekday.slice(1),
        // "30 ноября": with a day number the month is in the genitive.
        dayMonth: format(date, 'd MMMM', { locale: ruLocale }),
    };
}

/** The short month under a day chip: «дек.», «дек.», «Dec» (a short name is kept whole: «май»). */
export function formatShortMonth(dateString: string, locale: Locale): string {
    const date = new Date(`${dateString}T12:00:00`);
    if (locale === 'en') return format(date, 'MMM', { locale: enUS });
    const name = locale === 'ky' ? kyMonthName(date.getMonth() + 1) : format(date, 'LLL', { locale: ruLocale });
    return name.length <= 4 || name.endsWith('.') ? name : `${name.slice(0, 3)}.`;
}

/**
 * A service price in the app language: "X - Y сом", "от X сом", "до Y сом", "X сом" or null.
 * `compact` gives the service list form: "X–Y сом", and "X сом" for a price "from X".
 */
export function formatBookingPrice(
    service: PriceRange | undefined | null,
    t: Translate,
    { compact = false }: { compact?: boolean } = {},
): string | null {
    if (!service) return null;
    // 0 in the base is a price that was not filled in.
    const from = service.price_from || null;
    const to = service.price_to || null;
    if (from != null && to != null && from !== to) {
        return t(compact ? 'booking.price.rangeCompact' : 'booking.price.range', { from, to });
    }
    if (from != null) {
        return to != null || compact ? t('booking.price.value', { price: from }) : t('booking.price.from', { price: from });
    }
    if (to != null) return t('booking.price.upTo', { price: to });
    return null;
}

/**
 * What the visit costs: its services together, by the price list as it is now. Several services without prices (an older server) give
 * nothing: the price of the first one would be wrong for the visit.
 */
export function visitPrice(visit: { service?: PriceRange | null; services?: readonly PriceRange[] | null } | null | undefined): PriceRange | null {
    const services = visit?.services ?? [];
    if (services.length < 2) return visit?.service ?? null;
    if (services.some((service) => service.price_from == null)) return null;
    const sum = (of: (service: PriceRange) => number) => services.reduce((total, service) => total + of(service), 0) || null;
    return { price_from: sum((service) => service.price_from ?? 0), price_to: sum((service) => service.price_to ?? service.price_from ?? 0) };
}

/** «Чт, 10 декабря» of a YYYY-MM-DD day. */
export function dayName(day: string, locale: Locale): string {
    const label = formatBookingDateLabel(day, locale);
    return `${label.weekday}, ${label.dayMonth}`;
}

/** The chosen visit in one line: «Пн, 7 декабря • 15:00–16:00» (times in the business zone). */
export function formatBookingWhen(
    day: string,
    slot: { start_at: string; end_at: string } | null | undefined,
    timeZone: string,
    locale: Locale,
): string {
    const date = dayName(day, locale);
    if (!slot) return date;
    return `${date} • ${formatTimeSlot(slot.start_at, timeZone)}–${formatTimeSlot(slot.end_at, timeZone)}`;
}
