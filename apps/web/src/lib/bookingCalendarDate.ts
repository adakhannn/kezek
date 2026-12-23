import { format, type Locale } from 'date-fns';
import { enGB, ru } from 'date-fns/locale';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

import { formatLocalizedDate, KY_WEEKDAYS } from './kyDateFormat';

export type BookingDayLocale = Locale | 'ru' | 'ky' | 'en';

// date-fns has no Kyrgyz locale. Kyrgyz labels come from kyDateFormat, which is
// deterministic across server/browser ICU installations and uses the business timezone.

/** The date and time of a visit in words: «27 ноября 2026 г. в 19:00». */
export function formatBookingDateTime(date: Date, timezone: string, locale: 'ru' | 'ky' | 'en'): string {
    return formatLocalizedDate(date, locale, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: timezone });
}

export function toBookingCalendarDate(date: Date, timezone: string): Date {
    const [year, month, day] = formatInTimeZone(date, timezone, 'yyyy-MM-dd')
        .split('-')
        .map(Number);

    return new Date(year, month - 1, day, 0, 0, 0, 0);
}

export function fromBookingCalendarDate(date: Date, timezone: string): Date {
    const dateString = format(date, 'yyyy-MM-dd');
    return fromZonedTime(`${dateString}T00:00:00`, timezone);
}

export function formatBookingWeekday(date: Date, timezone: string, locale: BookingDayLocale): string {
    return locale === 'ky'
        ? KY_WEEKDAYS[Number(formatInTimeZone(date, timezone, 'i')) - 1]
        : formatInTimeZone(date, timezone, 'EEEE', {
            locale: typeof locale === 'string' ? (locale === 'en' ? enGB : ru) : locale,
        });
}

export function formatBookingDayLabel(date: Date, timezone: string, locale: BookingDayLocale): string {
    const dateString = formatInTimeZone(date, timezone, 'dd.MM.yyyy');
    return `${dateString} (${formatBookingWeekday(date, timezone, locale)})`;
}
