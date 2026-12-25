import { asSimpleHours, dayToRepeat, DEFAULT_SIMPLE_HOURS, repeatDay, simpleHoursProblem, simpleWeek, WEEK_DAYS } from './weekHours';

const closed = { intervals: [], breaks: [] };
const open = { intervals: [{ start: '09:00', end: '19:00' }], breaks: [{ start: '13:00', end: '14:00' }] };

describe('one opening time for several weekdays', () => {
    const shop = { start: '10:00', end: '19:00', days: [1, 2, 3, 4, 5, 6] };

    test('becomes seven rows, Monday first, and is read back from them', () => {
        const week = simpleWeek(shop);
        expect(week.map((day) => day.day_of_week)).toEqual([1, 2, 3, 4, 5, 6, 0]);
        expect(week[0]).toEqual({ day_of_week: 1, intervals: [{ start: '10:00', end: '19:00' }], breaks: [] });
        expect(week[6]).toEqual({ day_of_week: 0, ...closed });
        expect(asSimpleHours(week)).toEqual(shop);
        expect(asSimpleHours(simpleWeek(DEFAULT_SIMPLE_HOURS))).toEqual({ start: '09:00', end: '20:00', days: [...WEEK_DAYS] });
    });

    test('the days may come in any order, and closed ones may be missing', () => {
        const [monday, tuesday] = simpleWeek({ ...shop, days: [1, 2] });
        expect(asSimpleHours([tuesday, monday])).toEqual({ ...shop, days: [1, 2] });
    });

    test('a week that it cannot show is not simplified', () => {
        const day = (day_of_week: number, hours = open) => ({ day_of_week, ...hours });
        const plain = { intervals: open.intervals, breaks: [] };
        expect(asSimpleHours([])).toBeNull();
        expect(asSimpleHours([day(1, closed)])).toBeNull();
        expect(asSimpleHours([day(1)])).toBeNull();
        expect(asSimpleHours([day(1, plain), day(2, { intervals: [{ start: '10:00', end: '19:00' }], breaks: [] })])).toBeNull();
        expect(asSimpleHours([day(1, { intervals: [{ start: '09:00', end: '12:00' }, { start: '14:00', end: '19:00' }], breaks: [] })])).toBeNull();
    });

    test('what stops the form', () => {
        expect(simpleHoursProblem(DEFAULT_SIMPLE_HOURS)).toBeNull();
        expect(simpleHoursProblem({ ...shop, days: [] })).toBe('days');
        for (const wrong of [{ start: '' }, { end: '24:00' }, { start: '19:00' }, { start: '20:00' }, { start: '9:00' }]) {
            expect(simpleHoursProblem({ ...shop, ...wrong })).toBe('time');
        }
    });
});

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
