'use client';

import { formatCalendarDayShort, type VisitLocale } from '@shared-client/visitFormat';
import { useState, type MouseEvent } from 'react';

import { useLanguage } from '../i18n/LanguageProvider';

import { addCalendarDays, homeDayOf, homeDays, homeToday, type HomeDay, type HomeDayKind } from './homeModel';

import { DayStrip, type DayStripDay } from '@/components/ui/DayStrip';
import { Dialog } from '@/components/ui/Dialog';
import { SegmentedControl } from '@/components/ui/SegmentedControl';

type Translate = (key: string, fallback?: string) => string;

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
 * Сегодня / Завтра / Другой день (direction §3.2). «Другой день» opens a sheet with the next 14 days;
 * once picked, the third segment shows that date. Days are Asia/Bishkek dates.
 */
export function DaySwitch({ value, onChange, now }: { value: HomeDay; onChange: (day: HomeDay) => void; now?: Date }) {
    const { t, locale } = useLanguage();
    const translate = t as Translate;
    const visitLocale = (locale === 'ky' || locale === 'en' ? locale : 'ru') as VisitLocale;
    const [sheetOpen, setSheetOpen] = useState(false);
    const today = homeToday(now);

    const otherLabel = value.kind === 'other'
        ? formatCalendarDayShort(value.day, visitLocale, now)
        : translate('home.day.other');

    const days = homeDays(now);
    const stripDays: DayStripDay[] = days.map((day) => {
        const full = formatCalendarDayShort(day, visitLocale, now);
        return {
            key: day,
            weekday: full.split(',')[0],
            day: String(Number(day.slice(8, 10))),
            ariaLabel: day === today ? `${translate('home.day.today')}, ${full}` : full,
        };
    });

    function choose(kind: HomeDayKind) {
        if (kind === 'other') {
            setSheetOpen(true);
            return;
        }
        onChange({ kind, day: kind === 'today' ? today : addCalendarDays(today, 1) });
    }

    // A tap on the already chosen «Другой день» opens the sheet again to change the date.
    function onClickCapture(event: MouseEvent<HTMLDivElement>) {
        const radio = (event.target as HTMLElement).closest('[role="radio"]');
        if (value.kind === 'other' && radio && radio === event.currentTarget.querySelectorAll('[role="radio"]')[2]) {
            setSheetOpen(true);
        }
    }

    return (
        <>
            <div onClickCapture={onClickCapture} data-testid="day-switch">
                <SegmentedControl<HomeDayKind>
                    fullWidth
                    ariaLabel={translate('home.day.label')}
                    value={value.kind}
                    onChange={choose}
                    options={[
                        { value: 'today', label: translate('home.day.today') },
                        { value: 'tomorrow', label: translate('home.day.tomorrow') },
                        { value: 'other', label: otherLabel },
                    ]}
                />
            </div>
            <Dialog
                open={sheetOpen}
                onClose={() => setSheetOpen(false)}
                title={translate('home.day.sheetTitle')}
                variant="sheet"
                size="md"
            >
                <p className="kz-type-caption mb-2 text-[var(--text-muted)]">{monthsCaption(days, translate)}</p>
                <DayStrip
                    days={stripDays}
                    selectedKey={value.day}
                    ariaLabel={translate('home.day.label')}
                    onSelect={(day) => {
                        setSheetOpen(false);
                        onChange(homeDayOf(day, now));
                    }}
                />
            </Dialog>
        </>
    );
}
