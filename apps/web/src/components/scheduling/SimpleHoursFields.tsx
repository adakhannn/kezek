'use client';

import { WEEK_DAYS, type SimpleHours } from '@shared-client/weekHours';
import { clsx } from 'clsx';

import { timeInputClass } from './DayHoursEditor';
import { formatIsoWeekdayShort } from './scheduleDays';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { formatBookingWeekday } from '@/lib/bookingCalendarDate';

/**
 * One opening time and the days it is for: the hours of a new branch are asked this way, and a branch whose open days are alike
 * is edited this way. Breaks and different days are in BranchScheduleEditor.
 */
export function SimpleHoursFields({ value, change, problem, disabled = false }: {
    value: SimpleHours; change: (value: SimpleHours) => void;
    /** What the last save refused (simpleHoursProblem). */
    problem?: 'time' | 'days' | null; disabled?: boolean;
}) {
    const { t, locale } = useLanguage();
    const time = (part: 'start' | 'end') => (
        <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
            {t(part === 'start' ? 'scheduling.simple.from' : 'scheduling.simple.to')}
            <input type="time" className={clsx(timeInputClass, 'w-[7.25rem]!')} disabled={disabled} value={value[part]} aria-invalid={problem === 'time' ? 'true' : undefined}
                aria-label={t(part === 'start' ? 'scheduling.start' : 'scheduling.end')}
                onChange={(event) => change({ ...value, [part]: event.target.value })} />
        </label>
    );
    const toggle = (day: number) => change({
        ...value, days: WEEK_DAYS.filter((other) => (other === day ? !value.days.includes(day) : value.days.includes(other))),
    });

    return (
        <div className="space-y-3" data-testid="simple-hours">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">{time('start')}{time('end')}</div>
            <div role="group" aria-label={t('scheduling.simple.days')} className="grid max-w-[28rem] grid-cols-7 gap-1.5">
                {WEEK_DAYS.map((day) => {
                    const on = value.days.includes(day);
                    return (
                        // Seven in a row on a phone: narrower than the 44 px every other button of the cabinet has.
                        <button key={day} type="button" disabled={disabled} aria-pressed={on} onClick={() => toggle(day)}
                            data-problem={problem === 'days' && day === WEEK_DAYS[0] ? 'true' : undefined}
                            aria-label={formatBookingWeekday(new Date(Date.UTC(2026, 0, 4 + day)), 'UTC', locale)}
                            className={clsx('min-h-[44px] min-w-0! rounded-[var(--radius-md)] border text-sm font-medium disabled:opacity-50',
                                on
                                    ? 'border-transparent bg-[var(--selected-ink)] text-[var(--on-selected)]'
                                    : 'border-[var(--border-default)] bg-[var(--surface-card)] text-[var(--text-muted)]')}>
                            {formatIsoWeekdayShort(String(day || 7), locale)}
                        </button>
                    );
                })}
            </div>
            {problem ? <p role="alert" className="type-caption text-[var(--status-danger)]">{t(problem === 'time' ? 'scheduling.simple.badTime' : 'scheduling.simple.noDays')}</p> : null}
        </div>
    );
}
