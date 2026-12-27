'use client';

import type { VisitLocale } from '@shared-client/visitFormat';
import { useState } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import styles from './home.module.css';
import { addCalendarDays, homeDays, homeToday, parseHomeDay, type HomeDay, type HomeDayKind } from './homeModel';
import { comingDay } from './nearestTime';

import { DayStrip, type DayStripDay } from '@/components/ui/DayStrip';
import { Dialog } from '@/components/ui/Dialog';

type Translate = (key: string, fallback?: string) => string;

const KINDS: readonly HomeDayKind[] = ['today', 'tomorrow', 'other'];
const MONTH_KEYS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'] as const;

/** «Декабрь» or «Декабрь – январь» for the days in the sheet (no month inside the chips, §3.6). */
export function monthsCaption(days: readonly string[], t: Translate): string {
    const months = [...new Set(days.map((day) => Number(day.slice(5, 7)) - 1))];
    const names = months.map((index) => t(`monthPicker.months.${MONTH_KEYS[index]}`));
    if (names.length <= 1) return names[0] ?? '';
    const [first, ...rest] = names;
    return `${first} – ${rest.map((name) => name.toLowerCase()).join(' – ')}`;
}

/**
 * Сегодня / Завтра / Другой день (direction §3.2): the amber sign the plates hang under. «Другой день» opens a sheet with the next
 * 14 days; once picked, the third button shows that date and opens the sheet again. Days are Asia/Bishkek dates.
 */
export function DaySwitch({ value, onChange, now }: { value: HomeDay; onChange: (day: HomeDay) => void; now: Date }) {
    const { t, locale } = useLanguage();
    const translate = t as Translate;
    const visitLocale: VisitLocale = locale;
    const [sheetOpen, setSheetOpen] = useState(false);
    const today = homeToday(now);
    const days = homeDays(now);
    const stripDays: DayStripDay[] = days.map((day) => {
        const full = comingDay(day, visitLocale);
        return {
            key: day,
            weekday: full.split(',')[0],
            day: String(Number(day.slice(8, 10))),
            ariaLabel: day === today ? `${translate('home.day.today')}, ${full}` : full,
        };
    });

    const label = (kind: HomeDayKind) => (kind === 'other' && value.kind === 'other'
        ? comingDay(value.day, visitLocale)
        : translate(`home.day.${kind}`));
    const choose = (kind: HomeDayKind) => {
        if (kind === 'other') setSheetOpen(true);
        else onChange({ kind, day: kind === 'today' ? today : addCalendarDays(today, 1) });
    };

    return (
        <>
            <div role="group" aria-label={translate('home.day.label')} className={styles.day} data-testid="day-switch">
                {KINDS.map((kind) => (
                    <button
                        key={kind}
                        type="button"
                        aria-pressed={value.kind === kind}
                        aria-haspopup={kind === 'other' ? 'dialog' : undefined}
                        data-day={kind}
                        onClick={() => choose(kind)}
                    >
                        {label(kind)}
                    </button>
                ))}
            </div>
            <Dialog open={sheetOpen} onClose={() => setSheetOpen(false)} title={translate('home.day.sheetTitle')} variant="sheet" size="md">
                <p className="kz-type-caption mb-2 text-[var(--text-muted)]">{monthsCaption(days, translate)}</p>
                <DayStrip
                    days={stripDays}
                    selectedKey={value.day}
                    ariaLabel={translate('home.day.label')}
                    onSelect={(day) => {
                        setSheetOpen(false);
                        onChange(parseHomeDay(day, now));
                    }}
                />
            </Dialog>
        </>
    );
}
