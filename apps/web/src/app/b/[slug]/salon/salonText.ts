/**
 * Words of the salon page that depend on the day or the hours (direction C §5.2): the panel's day,
 * the nearest time and the opening line. Pure, so tests and the app (M3) can share the expectations.
 */
import { formatCalendarDayShort, formatVisitTime, type VisitLocale } from '@shared-client/visitFormat';

import type { OpeningState } from './salonModel';

import { addCalendarDays } from '@/app/_components/home/homeModel';

type Translate = (key: string, fallback?: string) => string;

export type DayWord = 'today' | 'tomorrow' | 'date';

export function dayWord(day: string, today: string): DayWord {
    if (day === today) return 'today';
    return day === addCalendarDays(today, 1) ? 'tomorrow' : 'date';
}

/** «Сегодня», «Завтра» or «Пт, 11 дек.»: the panel title's day. */
export function panelDayTitle(day: string, today: string, locale: VisitLocale, t: Translate, now?: Date): string {
    const kind = dayWord(day, today);
    if (kind === 'today') return t('home.day.today');
    if (kind === 'tomorrow') return t('home.day.tomorrow');
    return formatCalendarDayShort(day, locale, now);
}

/** «Сегодня мест нет», «Завтра мест нет», «Пт, 11 дек. мест нет». */
export function panelNoneLine(day: string, today: string, locale: VisitLocale, t: Translate, now?: Date): string {
    const kind = dayWord(day, today);
    if (kind === 'today') return t('business.panel.noneToday');
    if (kind === 'tomorrow') return t('business.panel.noneTomorrow');
    return t('business.panel.noneOnDate').replace('{date}', formatCalendarDayShort(day, locale, now));
}

/** «завтра 10:00», «пт, 11 дек. 10:00» (lowercase inside a sentence in ru/ky, as on home rows). */
export function nearestWhen(nearestDay: string, startAt: string, tz: string, today: string, locale: VisitLocale, t: Translate, now?: Date): string {
    const kind = dayWord(nearestDay, today);
    const time = formatVisitTime(startAt, tz);
    if (kind === 'today') return `${t('home.row.today')} ${time}`;
    if (kind === 'tomorrow') return `${t('home.row.tomorrow')} ${time}`;
    const date = formatCalendarDayShort(nearestDay, locale, now);
    return `${locale === 'en' ? date : date.charAt(0).toLowerCase() + date.slice(1)} ${time}`;
}

/** «Открыто до 20:00», «Закрыто · откроется в 09:00», «Сегодня выходной», … */
export function openingText(state: OpeningState, t: Translate): string {
    switch (state.kind) {
        case 'open':
            return t('business.salon.openUntil').replace('{time}', state.until);
        case 'allDay':
            return t('business.salon.openAllDay');
        case 'opensAt':
            return t('business.salon.opensAt').replace('{time}', state.at);
        case 'opensTomorrow':
            return t('business.salon.opensTomorrow').replace('{time}', state.at);
        case 'closedToday':
            return t('business.salon.closedToday');
        default:
            return t('business.salon.closed');
    }
}
