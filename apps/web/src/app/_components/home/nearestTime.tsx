import { formatCalendarDayShort, formatVisitTime, type VisitLocale } from '@shared-client/visitFormat';
import { clsx } from 'clsx';

import { nearestDayKind } from './homeModel';

type Translate = (key: string, fallback?: string) => string;

/** «пт, 11 дек.» under a time: the weekday is lowercase inside a sentence in ru/ky, not in English. */
function lowerFirst(value: string, locale: VisitLocale): string {
    return locale === 'en' ? value : value.charAt(0).toLowerCase() + value.slice(1);
}

/** A day of the coming weeks: «Пт, 11 дек.». Without the year over the New Year too: it can be no other one. */
export function comingDay(day: string, locale: VisitLocale): string {
    return formatCalendarDayShort(day, locale, new Date(`${day}T12:00:00Z`));
}

/** One start in words, on the home plates and on the map: «14:00» and «сегодня» / «завтра» / «пт, 11 дек.». */
export function nearestStartLabels(
    start: { startAt: string; day: string; tz: string },
    locale: VisitLocale,
    t: Translate,
    now: Date = new Date(),
) {
    const time = formatVisitTime(start.startAt, start.tz);
    const kind = nearestDayKind(start.day, now);
    const dayLabel = kind === 'today'
        ? t('home.row.today')
        : kind === 'tomorrow'
            ? t('home.row.tomorrow')
            : lowerFirst(comingDay(start.day, locale), locale);
    return { time, dayLabel, today: kind === 'today' };
}

/** The right-hand nearest block of a map row or card (§5.8): time `headline` tabular, the day word in `label`. */
export function NearestTimeBlock({ time, dayLabel, today, testId }: { time: string; dayLabel: string; today: boolean; testId?: string }) {
    return (
        <span className="flex min-w-16 flex-col items-end text-right" data-testid={testId}>
            <span className="kz-type-headline kz-tabular text-[var(--text-primary)]">{time}</span>
            <span
                className={clsx(
                    'kz-type-label whitespace-nowrap',
                    today ? 'text-[var(--now-text)]' : 'text-[var(--text-muted)]',
                )}
            >
                {dayLabel}
            </span>
        </span>
    );
}
