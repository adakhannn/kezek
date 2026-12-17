'use client';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { shiftDay } from '@/lib/administrator/deskDay';

/** A week back and 60 days ahead: what the laptop may show. */
export function DayPicker({ day, today, onDay }: { day: string; today: string; onDay: (day: string) => void }) {
    const { t } = useLanguage();
    const [first, last] = [shiftDay(today, -7), shiftDay(today, 60)];
    return (
        <div className="flex flex-wrap items-end gap-2">
            <div className="flex w-full items-end gap-2 sm:w-auto">
                <Button type="button" variant="outline" disabled={day <= first} aria-label={t('administrator.prevDay')} onClick={() => onDay(shiftDay(day, -1))}>←</Button>
                <Input
                    type="date"
                    containerClassName="min-w-0 flex-1 sm:min-w-44"
                    label={t('administrator.date')}
                    min={first}
                    max={last}
                    value={day}
                    onChange={(event) => { const { value } = event.target; if (value && value >= first && value <= last) onDay(value); }}
                />
                <Button type="button" variant="outline" disabled={day >= last} aria-label={t('administrator.nextDay')} onClick={() => onDay(shiftDay(day, 1))}>→</Button>
            </div>
            {day !== today ? <Button type="button" variant="ghost" onClick={() => onDay(today)}>{t('administrator.today')}</Button> : null}
        </div>
    );
}
