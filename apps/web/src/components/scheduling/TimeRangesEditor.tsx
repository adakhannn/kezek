'use client';

import { X } from 'lucide-react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { TimeRange } from '@/lib/scheduling/model';

export function TimeRangesEditor({ label, ranges, change, add, suggest }: {
    label: string; ranges: TimeRange[]; change: (ranges: TimeRange[]) => void;
    /** The words of the button that adds a range, and the hours it starts with; empty times when nothing can be suggested. */
    add: string; suggest?: TimeRange | null;
}) {
    const { t } = useLanguage();
    return <fieldset className="min-w-0 space-y-2">
        <legend className="mb-2 text-sm font-medium">{label}</legend>
        {ranges.map((range, index) => <div key={index} className="flex flex-wrap items-end gap-2">
            {(['start', 'end'] as const).map(part => <label key={part} className="flex min-w-[5.5rem] flex-1 flex-col gap-1 text-xs">
                {t(part === 'start' ? 'scheduling.start' : 'scheduling.end')}
                <input type="time" aria-label={`${label}: ${part === 'start' ? t('scheduling.start') : t('scheduling.end')} ${index + 1}`}
                    className="w-full min-w-0 rounded-lg border border-slate-500/40 bg-transparent px-1.5 py-2 text-base sm:px-2"
                    value={range[part]} onChange={e => change(ranges.map((r, i) => i === index ? { ...r, [part]: e.target.value } : r))} />
            </label>)}
            <button type="button" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--surface-emphasis)]"
                aria-label={`${label}: ${t('scheduling.remove')} ${index + 1}`} title={t('scheduling.remove')}
                onClick={() => change(ranges.filter((_, i) => i !== index))}><X size={18} aria-hidden="true" /></button>
        </div>)}
        {ranges.length < 8 && <button type="button" className="min-h-11 text-left text-sm font-medium text-[var(--accent-text)] underline"
            onClick={() => change([...ranges, suggest ? { ...suggest } : { start: '', end: '' }])}>{add}</button>}
    </fieldset>;
}
