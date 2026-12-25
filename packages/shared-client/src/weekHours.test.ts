import { dayToRepeat, repeatDay } from './weekHours';

const closed = { intervals: [], breaks: [] };
const open = { intervals: [{ start: '09:00', end: '19:00' }], breaks: [{ start: '13:00', end: '14:00' }] };

describe('the same hours every day', () => {
    test('the first open day is offered while another day differs from it', () => {
        expect(dayToRepeat([closed, closed])).toBe(-1);
        expect(dayToRepeat([closed, open, closed])).toBe(1);
        expect(dayToRepeat([open, open])).toBe(-1);
        expect(dayToRepeat([open, { ...open, breaks: [] }])).toBe(0);
    });

    test('the order of the fields in saved hours is not a difference', () => {
        expect(dayToRepeat([open, { intervals: [{ end: '19:00', start: '09:00' }], breaks: open.breaks }])).toBe(-1);
    });

    test('hours and breaks go to every day, each with its own copy', () => {
        const week = repeatDay([{ day_of_week: 1, ...open }, { day_of_week: 0, ...closed }], 0);
        expect(week).toEqual([{ day_of_week: 1, ...open }, { day_of_week: 0, ...open }]);
        week[1].intervals[0].start = '10:00';
        expect(week[0].intervals[0].start).toBe('09:00');
        expect(open.intervals[0].start).toBe('09:00');
    });
});
