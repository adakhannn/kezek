import { emptyWeek, validatePublishSchedule, validDate } from '@/lib/scheduling/model';

const command = () => ({ kind: 'week' as const, from: '2026-09-28', branchId: '00000000-0000-0000-0000-000000000001', expectedRevision: 0, days: emptyWeek() });
describe('explicit schedule contract', () => {
    test('public publication rejects internal reset markers', () => {
        const input = { ...command(), kind: 'day', days: { day: { intervals: [], breaks: [], use_regular: true } } };
        expect(() => validatePublishSchedule(input)).toThrow('SCHEDULE_INVALID');
    });
    test('an explicit week of days off is valid; no hours are invented', () => {
        const input = command(); expect(() => validatePublishSchedule(input)).not.toThrow();
        expect(input.days['1'].intervals).toEqual([]);
    });
    test('all weekdays are mandatory', () => {
        const input = command(); delete input.days['7']; expect(() => validatePublishSchedule(input)).toThrow();
    });
    test('multiple intervals and contained breaks survive validation unchanged', () => {
        const input = command();
        input.days['1'] = { intervals: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '18:00' }], breaks: [{ start: '10:00', end: '10:15' }] };
        const before = JSON.stringify(input); validatePublishSchedule(input); expect(JSON.stringify(input)).toBe(before);
    });
    test.each([
        [{ start: '18:00', end: '09:00' }], [{ start: '09:00', end: '09:00' }],
        [{ start: '09:00', end: '26:00' }], [{ start: '09:00', end: '13:00' }, { start: '12:00', end: '18:00' }],
    ])('rejects invalid intervals %p', (...ranges) => {
        const input = command(); input.days['1'].intervals = ranges;
        expect(() => validatePublishSchedule(input)).toThrow();
    });
    test('a break cannot exist on a day off', () => {
        const input = command(); input.days['1'].breaks = [{ start: '13:00', end: '14:00' }];
        expect(() => validatePublishSchedule(input)).toThrow();
    });
    test('invalid calendar dates are rejected', () => {
        expect(validDate('2026-02-30')).toBe(false); expect(validDate('2028-02-29')).toBe(true);
    });
    test('a shift cycle has exactly its days 1..N, 2 to 28 of them, for the regular schedule only (20261231350000)', () => {
        const day = { intervals: [{ start: '09:00', end: '18:00' }], breaks: [] }, off = { intervals: [], breaks: [] };
        const cycle = { ...command(), days: { 1: day, 2: day, 3: off, 4: off }, cycleLength: 4 };
        expect(() => validatePublishSchedule(cycle)).not.toThrow();
        expect(() => validatePublishSchedule({ ...cycle, cycleLength: 5 })).toThrow('SCHEDULE_INVALID');
        expect(() => validatePublishSchedule({ ...cycle, days: { ...cycle.days, 5: off } })).toThrow('SCHEDULE_INVALID');
        expect(() => validatePublishSchedule({ ...cycle, cycleLength: 1, days: { 1: day } })).toThrow('SCHEDULE_INVALID');
        expect(() => validatePublishSchedule({ ...cycle, cycleLength: 2.5 })).toThrow('SCHEDULE_INVALID');
        expect(() => validatePublishSchedule({ ...cycle, kind: 'day', days: { day }, cycleLength: 2 })).toThrow('SCHEDULE_INVALID');
        const long = Object.fromEntries(Array.from({ length: 28 }, (_, i) => [String(i + 1), i % 2 ? off : day]));
        expect(() => validatePublishSchedule({ ...cycle, days: long, cycleLength: 28 })).not.toThrow();
    });
    test('day override and revision are validated', () => {
        const input = { ...command(), kind: 'day', days: { day: { intervals: [], breaks: [] } } };
        expect(() => validatePublishSchedule(input)).not.toThrow();
        expect(() => validatePublishSchedule({ ...input, expectedRevision: -1 })).toThrow();
    });
});
