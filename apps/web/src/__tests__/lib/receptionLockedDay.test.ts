import { isQuiet, masterNow } from '@/app/reception/lockedDayModel';
import type { LockedDay, LockedMaster } from '@/lib/reception/screenTypes';

const ZONE = 'Asia/Bishkek';
const DAY = '2026-12-17';
const at = (time: string) => Date.parse(`${DAY}T${time}:00+06:00`);
const span = (start: string, end: string) => ({ start, end });
const busy = (from: string, to: string) => ({ start_at: new Date(at(from)).toISOString(), end_at: new Date(at(to)).toISOString() });
const master = (over: Partial<LockedMaster> = {}): LockedMaster => ({
    name: 'Айгуль', hours: [span('09:00:00', '18:00:00')], breaks: [span('13:00:00', '14:00:00')], busy: [busy('10:00', '11:00'), busy('11:00', '11:50')], waiting: 0, ...over,
});
const day = (staff: LockedMaster[]): LockedDay => ({ day: DAY, closed: null, staff });
const now = (value: LockedMaster, time: string) => masterNow(value, day([value]), ZONE, at(time));

it('is free until the next visit, or without an end when nothing more is planned', () => {
    expect(now(master(), '09:20')).toEqual({ kind: 'free', until: '10:00' });
    expect(now(master(), '12:00')).toEqual({ kind: 'free', until: '13:00' });
    expect(now(master(), '15:00')).toEqual({ kind: 'free', until: null });
});
it('is busy until the last of the visits that follow each other; less than 15 minutes between them is no free time', () => {
    expect(now(master(), '10:30')).toEqual({ kind: 'busy', until: '11:50' });
    expect(now(master({ busy: [busy('10:00', '11:00'), busy('11:14', '12:00')] }), '10:30')).toEqual({ kind: 'busy', until: '12:00' });
    expect(now(master({ busy: [busy('10:00', '11:00'), busy('11:15', '12:00')] }), '10:30')).toEqual({ kind: 'busy', until: '11:00' });
});
it('a break is a break, and a visit right after it makes it «занято»', () => {
    expect(now(master(), '13:10')).toEqual({ kind: 'break', until: '14:00' });
    expect(now(master({ busy: [busy('14:00', '15:00')] }), '13:10')).toEqual({ kind: 'busy', until: '15:00' });
});
it('says when the day starts, that it is over, and that there is none', () => {
    expect(now(master(), '08:00')).toEqual({ kind: 'later', at: '09:00' });
    expect(now(master(), '18:00')).toEqual({ kind: 'over' });
    expect(now(master({ hours: [], breaks: [], busy: [] }), '10:00')).toEqual({ kind: 'off' });
    // Two halves of a day.
    expect(now(master({ hours: [span('09:00', '12:00'), span('16:00', '19:00')], breaks: [], busy: [] }), '13:00')).toEqual({ kind: 'later', at: '16:00' });
});
it('a visit outside the hours is still a visit', () => {
    expect(now(master({ busy: [busy('18:30', '19:00')] }), '18:40')).toEqual({ kind: 'busy', until: '19:00' });
});
it('the tablet may ask less often when nobody works within an hour', () => {
    const quiet = (time: string) => isQuiet(day([master()]), ZONE, at(time));
    expect([quiet('07:30'), quiet('08:00'), quiet('12:00'), quiet('18:59'), quiet('19:30')]).toEqual([true, false, false, false, true]);
    expect(isQuiet(day([]), ZONE, at('12:00'))).toBe(true);
});
