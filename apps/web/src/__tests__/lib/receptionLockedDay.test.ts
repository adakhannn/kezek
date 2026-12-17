import { masterDay } from '@/app/reception/lockedDayModel';

const ZONE = 'Asia/Bishkek';
const DAY = '2026-12-17';
const at = (time: string) => Date.parse(`${DAY}T${time}:00+06:00`);
const span = (start: string, end: string) => ({ start, end });
const busy = (from: string, to: string) => ({ start_at: new Date(at(from)).toISOString(), end_at: new Date(at(to)).toISOString() });
const master = (over = {}) => ({ name: 'Айгуль', hours: [span('09:00:00', '18:00:00')], breaks: [span('13:00:00', '14:00:00')], busy: [busy('10:00', '11:00'), busy('11:00', '11:50')], waiting: 0, ...over });
const day = (value: ReturnType<typeof master>, now: number) => masterDay(value, DAY, ZONE, now).map(({ kind, from, to }) => `${kind} ${from}–${to}`);

it('shows the taken and the free time in order, without the break', () => {
    expect(day(master(), at('08:00'))).toEqual(['free 09:00–10:00', 'busy 10:00–11:00', 'busy 11:00–11:50', 'free 11:50–13:00', 'free 14:00–18:00']);
});
it('leaves out what is over and rounds the present up to 5 minutes', () => {
    expect(day(master(), at('11:52'))).toEqual(['free 11:55–13:00', 'free 14:00–18:00']);
    expect(day(master(), at('18:10'))).toEqual([]);
});
it('does not offer less than 15 minutes', () => {
    expect(day(master({ busy: [busy('09:10', '17:50')], breaks: [] }), at('08:00'))).toEqual(['busy 09:10–17:50']);
});
it('a visit outside the hours is still taken, a day without a shift is empty', () => {
    expect(day(master({ busy: [busy('18:30', '19:00')], breaks: [] }), at('17:00'))).toEqual(['free 17:00–18:00', 'busy 18:30–19:00']);
    expect(day(master({ hours: [], breaks: [], busy: [] }), at('08:00'))).toEqual([]);
});
