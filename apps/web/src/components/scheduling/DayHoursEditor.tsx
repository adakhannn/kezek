'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { ScheduleDay, TimeRange } from '@/lib/scheduling/model';

export const timeInputClass =
    'min-h-[44px] w-[6.75rem] rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-card)] ' +
    'px-2 text-[16px] text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none sm:w-[7.25rem] sm:px-3 sm:text-sm disabled:opacity-50';
const linkButtonClass =
    'inline-flex min-h-[44px] items-center text-sm font-medium text-[var(--accent-primary)] hover:underline disabled:opacity-50';
const removeButtonClass =
    'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-md)] text-sm text-[var(--text-muted)] ' +
    'hover:bg-[var(--surface-emphasis)] hover:text-[var(--text-primary)] disabled:opacity-50';

const MAX_RANGES = 8;

/**
 * Working hours of one day: «10:00 – 19:00», optional extra hours and breaks. `name` labels the
 * inputs for screen readers («Понедельник: Начало»).
 */
export function DayHoursEditor({ day, onChange, name, disabled = false }: {
    day: ScheduleDay; onChange: (day: ScheduleDay) => void; name: string; disabled?: boolean;
}) {
    const { t } = useLanguage();
    const setRanges = (field: 'intervals' | 'breaks', ranges: TimeRange[]) => onChange({ ...day, [field]: ranges });
    const row = (field: 'intervals' | 'breaks', range: TimeRange, index: number, ranges: TimeRange[]) => {
        const prefix = field === 'breaks'
            ? `${name}: ${t('scheduleForm.breakLabel')}${ranges.length > 1 ? ` ${index + 1}` : ''}`
            : `${name}${ranges.length > 1 ? ` (${index + 1})` : ''}`;
        const canRemove = field === 'breaks' || ranges.length > 1;
        return <div key={`${field}-${index}`} className="flex flex-wrap items-center gap-2">
            {field === 'breaks' && <span className="w-full text-xs font-medium text-[var(--text-muted)] sm:w-auto sm:min-w-[4.5rem]">{t('scheduleForm.breakLabel')}</span>}
            <input type="time" className={timeInputClass} disabled={disabled} value={range.start}
                aria-label={`${prefix}: ${t('scheduling.start')}`}
                onChange={e => setRanges(field, ranges.map((r, i) => i === index ? { ...r, start: e.target.value } : r))} />
            <span aria-hidden="true" className="text-[var(--text-muted)]">–</span>
            <input type="time" className={timeInputClass} disabled={disabled} value={range.end}
                aria-label={`${prefix}: ${t('scheduling.end')}`}
                onChange={e => setRanges(field, ranges.map((r, i) => i === index ? { ...r, end: e.target.value } : r))} />
            {canRemove && <button type="button" className={removeButtonClass} disabled={disabled}
                aria-label={`${prefix}: ${t('scheduling.remove')}`}
                onClick={() => setRanges(field, ranges.filter((_, i) => i !== index))}>✕</button>}
        </div>;
    };
    return <div className="space-y-2">
        {day.intervals.map((range, index) => row('intervals', range, index, day.intervals))}
        {day.breaks.map((range, index) => row('breaks', range, index, day.breaks))}
        <div className="flex flex-wrap gap-x-4">
            {day.intervals.length > 0 && day.breaks.length < MAX_RANGES && <button type="button" className={linkButtonClass} disabled={disabled}
                onClick={() => setRanges('breaks', [...day.breaks, { start: '', end: '' }])}>+ {t('scheduleForm.addBreak')}</button>}
            {day.intervals.length > 0 && day.intervals.length < MAX_RANGES && <button type="button" className={linkButtonClass} disabled={disabled}
                onClick={() => setRanges('intervals', [...day.intervals, { start: '', end: '' }])}>+ {t('scheduleForm.addInterval')}</button>}
        </div>
    </div>;
}
