'use client';

import {
    CYCLE_MAX_LENGTH, CYCLE_MIN_LENGTH, CYCLE_PRESETS, cyclePresetOf, cyclePreview, cycleSaveFrom, presetCycleDays, resizeCycle,
    type CycleDays, type CyclePreset,
} from '@shared-client/scheduleCycle';
import { clsx } from 'clsx';
import { useState } from 'react';

import { DayHoursEditor } from './DayHoursEditor';
import { cloneDay, dayTimesFilled, formatIsoWeekdayShort, isoWeekday, type BranchHoursRow } from './scheduleDays';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import type { ScheduleDay } from '@/lib/scheduling/model';

/** A shift cycle being edited: `start` is its day 1 (a business date, may be past), `days` are '1'..'length'. */
export type CycleDraft = { length: number; start: string; days: CycleDays };

const PREVIEW_DAYS = 14;

export const cycleChipClass = (active: boolean) => clsx(
    'min-h-[44px] rounded-full border px-3 text-sm font-medium',
    active
        ? 'border-[var(--accent-primary)] bg-[color:color-mix(in_srgb,var(--accent-primary)_12%,transparent)] text-[var(--text-primary)]'
        : 'border-[var(--border-default)] text-[var(--text-secondary)]',
);

/** The working day a new cycle takes its hours from: the first filled one, else empty times to fill in. */
export function cycleTemplate(days: Record<string, ScheduleDay>): ScheduleDay {
    const day = Object.keys(days).sort((a, b) => Number(a) - Number(b)).map((key) => days[key]).find((value) => value.intervals.length && dayTimesFilled(value));
    return day ? cloneDay(day) : { intervals: [{ start: '', end: '' }], breaks: [] };
}

/** Cycle days whose hours fit no opening range of the branch on any weekday (publish_staff_schedule refuses them). */
export function cycleOutsideBranch(rows: BranchHoursRow[], draft: CycleDraft): string[] {
    const open = rows.flatMap((row) => row.intervals ?? []);
    return Object.keys(draft.days).filter((key) => draft.days[key].intervals
        .some((work) => !open.some((range) => range.start <= work.start && range.end >= work.end)));
}

/**
 * «Сменный» in the regular schedule form: 2/2, 3/3 or the owner's own cycle, its first day and the hours of every day, with the
 * coming days drawn as they will be (before branch hours, absences and closures).
 */
export function CycleFields({ draft, today, disabled, onChange }: {
    draft: CycleDraft; today: string; disabled: boolean; onChange: (draft: CycleDraft) => void;
}) {
    const { t, locale } = useLanguage();
    // «Свой цикл» stays chosen even while its days happen to look like 2/2.
    const [customChosen, setCustomChosen] = useState(false);
    const preset: CyclePreset = customChosen ? 'custom' : cyclePresetOf(draft.days, draft.length);
    const dayName = (key: string) => t('scheduleCycle.day').replace('{n}', key);
    const from = cycleSaveFrom(draft.start, today);
    const preview = cyclePreview(draft.days, draft.length, draft.start, from, PREVIEW_DAYS);

    function choose(next: CyclePreset) {
        setCustomChosen(next === 'custom');
        if (next === 'custom') return;
        const { work, off } = CYCLE_PRESETS[next];
        onChange({ ...draft, length: work + off, days: presetCycleDays(work, off, cycleTemplate(draft.days)) });
    }

    function toggle(key: string, works: boolean) {
        const day = works ? cycleTemplate(draft.days) : { intervals: [], breaks: [] };
        onChange({ ...draft, days: { ...draft.days, [key]: day } });
    }

    const presets: { id: CyclePreset; label: string; hint: string }[] = [
        { id: '2/2', label: t('scheduleCycle.preset22'), hint: t('scheduleCycle.preset22Hint') },
        { id: '3/3', label: t('scheduleCycle.preset33'), hint: t('scheduleCycle.preset33Hint') },
        { id: 'custom', label: t('scheduleCycle.presetCustom'), hint: t('scheduleCycle.presetCustomHint') },
    ];

    return <div className="space-y-4" data-testid="cycle-fields">
        <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-[var(--text-primary)]">{t('scheduleCycle.presetLabel')}</legend>
            <div className="flex flex-wrap gap-2">
                {presets.map((item) => <button key={item.id} type="button" disabled={disabled} aria-pressed={preset === item.id}
                    className={cycleChipClass(preset === item.id)} title={item.hint} onClick={() => choose(item.id)}>
                    {item.label}
                </button>)}
            </div>
            <p className="text-sm text-[var(--text-muted)]">{presets.find((item) => item.id === preset)?.hint}</p>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
            {preset === 'custom' && <Select label={t('scheduleCycle.length')} value={String(draft.length)} disabled={disabled}
                onChange={(e) => { const length = Number(e.target.value); onChange({ ...draft, length, days: resizeCycle(draft.days, length) }); }}>
                {Array.from({ length: CYCLE_MAX_LENGTH - CYCLE_MIN_LENGTH + 1 }, (_, i) => i + CYCLE_MIN_LENGTH)
                    .map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>}
            <div>
                <Input type="date" label={t(draft.days['1']?.intervals.length ? 'scheduleCycle.startWork' : 'scheduleCycle.startDay1')}
                    value={draft.start} disabled={disabled} required onChange={(e) => { if (e.target.value) onChange({ ...draft, start: e.target.value }); }} />
                {draft.start < today && <p className="mt-1 text-sm text-[var(--text-muted)]">{t('scheduleCycle.startPast')}</p>}
            </div>
        </div>

        <Card padding="none" className="divide-y divide-[var(--border-subtle)]">
            {Array.from({ length: draft.length }, (_, i) => String(i + 1)).map((key) => {
                const day = draft.days[key];
                const works = day.intervals.length > 0;
                const name = dayName(key);
                return <div key={key} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3">
                    <label className="flex min-h-[44px] min-w-[8rem] cursor-pointer items-center gap-3 font-medium text-[var(--text-primary)]">
                        <input type="checkbox" className="h-5 w-5 accent-[var(--accent-primary)]" checked={works} disabled={disabled}
                            aria-label={`${name}: ${t('scheduleForm.weekWorks')}`} onChange={(e) => toggle(key, e.target.checked)} />
                        <span>{name}</span>
                    </label>
                    <div className="min-w-0 flex-1">
                        {works
                            ? <DayHoursEditor day={day} name={name} disabled={disabled} onChange={(value) => onChange({ ...draft, days: { ...draft.days, [key]: value } })} />
                            : <p className="flex min-h-[44px] items-center text-[var(--text-muted)]">{t('scheduling.off')}</p>}
                    </div>
                </div>;
            })}
        </Card>

        <div className="space-y-2">
            <p className="text-sm font-medium text-[var(--text-primary)]">{t('scheduleCycle.preview')}</p>
            <ol className="grid grid-cols-7 gap-1" aria-label={t('scheduleCycle.preview')}>
                {preview.map((cell) => <li key={cell.date}
                    aria-label={`${formatIsoWeekdayShort(String(isoWeekday(cell.date)), locale)} ${Number(cell.date.slice(8))}: ${t(cell.works ? 'scheduleCycle.previewWorks' : 'scheduleCycle.previewOff')}`}
                    className={clsx('flex min-h-[44px] flex-col items-center justify-center rounded-[var(--radius-md)] border text-xs',
                        cell.works
                            ? 'border-[var(--accent-primary)] bg-[color:color-mix(in_srgb,var(--accent-primary)_14%,transparent)] font-semibold text-[var(--text-primary)]'
                            : 'border-[var(--border-subtle)] text-[var(--text-muted)]')}>
                    <span aria-hidden="true">{formatIsoWeekdayShort(String(isoWeekday(cell.date)), locale)}</span>
                    <span aria-hidden="true">{Number(cell.date.slice(8))}</span>
                </li>)}
            </ol>
            <p className="text-sm text-[var(--text-muted)]">{t('scheduleCycle.branchNote')}</p>
        </div>
    </div>;
}
