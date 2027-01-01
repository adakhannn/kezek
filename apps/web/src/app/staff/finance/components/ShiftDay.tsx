import { formatInTimeZone } from 'date-fns-tz';

import { financeDateLabel, financeDateValue } from '../utils/calendar';

import DatePickerPopover from '@/components/pickers/DatePickerPopover';

/** The day of the shift. The owner looks at a master's shift and may choose a former day, as in the app; a master sees today. */
export function ShiftDay({ date, timezone, choose, onChange }: { date: Date; timezone: string; choose: boolean; onChange: (date: Date) => void }) {
    const day = financeDateLabel(date)!;
    // The business time zone decides the day; its raw IANA name is not shown.
    if (!choose) return <>{day.split('-').reverse().join('.')}</>;
    return <DatePickerPopover value={day} max={formatInTimeZone(new Date(), timezone, 'yyyy-MM-dd')} onChange={(next) => onChange(financeDateValue(next))} />;
}
