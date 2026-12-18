import {
    addDaysYmd, cycleDayNumber, cycleDaysFrom, cycleForEditing, cyclePresetOf, cyclePreview, cycleSaveFrom, cycleWorkCount,
    daysBetween, isCycleLength, presetCycleDays, resizeCycle, rotateCycle, wholeCycle,
} from './scheduleCycle';

const hours = { intervals: [{ start: '09:00', end: '20:00' }], breaks: [] };
const off = { intervals: [], breaks: [] };

describe('scheduleCycle', () => {
    it('counts days across months and the new year', () => {
        expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
        expect(daysBetween('2027-03-01', '2027-02-27')).toBe(-2);
        expect(addDaysYmd('2028-02-28', 1)).toBe('2028-02-29');
        expect(addDaysYmd('2026-12-31', 1)).toBe('2027-01-01');
    });

    it('gives the day of the cycle as the server does, also before day 1', () => {
        expect(cycleDayNumber('2026-12-18', '2026-12-18', 4)).toBe(1);
        expect(cycleDayNumber('2027-01-01', '2026-12-18', 4)).toBe(3); // 14 days later
        expect(cycleDayNumber('2026-12-17', '2026-12-18', 4)).toBe(4);
        expect(cycleDayNumber('2026-12-14', '2026-12-18', 4)).toBe(1);
    });

    it('2/2 over 60 days from its first working day', () => {
        const days = presetCycleDays(2, 2, hours);
        const preview = cyclePreview(days, 4, '2026-12-20', '2026-12-18', 60);
        preview.forEach(({ date, day, works }) => {
            expect(day).toBe(cycleDayNumber(date, '2026-12-20', 4));
            expect(works).toBe(day <= 2);
        });
        expect(preview.filter((d) => d.works)).toHaveLength(30);
        expect(preview.slice(0, 4).map((d) => d.works)).toEqual([false, false, true, true]);
    });

    it('saves from another date with the same phase', () => {
        const days = presetCycleDays(3, 3, hours);
        const saved = cycleDaysFrom(days, 6, '2026-12-10', '2026-12-18'); // 8 days later: day 3 of the cycle comes first
        expect(Object.keys(saved)).toEqual(['1', '2', '3', '4', '5', '6']);
        expect([1, 2, 3, 4, 5, 6].map((k) => saved[String(k)].intervals.length > 0)).toEqual([true, false, false, false, true, true]);
        // Every date keeps its day: read back from the saved start.
        for (let i = 0; i < 30; i += 1) {
            const date = addDaysYmd('2026-12-18', i);
            expect(saved[String(cycleDayNumber(date, '2026-12-18', 6))]).toEqual(days[String(cycleDayNumber(date, '2026-12-10', 6))]);
        }
        expect(cycleSaveFrom('2026-12-10', '2026-12-18')).toBe('2026-12-18');
        expect(cycleSaveFrom('2026-12-20', '2026-12-18')).toBe('2026-12-20');
    });

    it('opens a saved cycle on its first working day not after today', () => {
        // Saved from 1 December starting with two free days: the working block starts on the 3rd, then every 4 days.
        const saved = { 1: off, 2: off, 3: hours, 4: hours };
        const { days, start } = cycleForEditing(saved, 4, '2026-12-01', '2026-12-18');
        expect(cyclePresetOf(days, 4)).toBe('2/2');
        expect(start).toBe('2026-12-15');
        expect(cycleDayNumber('2026-12-18', start, 4)).toBe(4);
        // Not started yet: its own first working day.
        expect(cycleForEditing(saved, 4, '2027-01-10', '2026-12-18').start).toBe('2027-01-12');
        // Saved today starting with a free day: the first day stays today's or earlier, so saving it again changes nothing.
        const today = cycleForEditing({ 1: off, 2: hours }, 2, '2026-12-18', '2026-12-18');
        expect(today).toEqual({ days: { 1: hours, 2: off }, start: '2026-12-17' });
        expect(cycleDaysFrom(today.days, 2, today.start, '2026-12-18')).toEqual({ 1: off, 2: hours });
        // All days work: day 1 stays.
        expect(cycleForEditing({ 1: hours, 2: hours }, 2, '2026-12-17', '2026-12-18').start).toBe('2026-12-17');
    });

    it('recognises the ready-made cycles and resizes a custom one', () => {
        expect(cyclePresetOf(presetCycleDays(3, 3, hours), 6)).toBe('3/3');
        expect(cyclePresetOf(presetCycleDays(2, 1, hours), 3)).toBe('custom');
        const grown = resizeCycle(presetCycleDays(2, 1, hours), 5);
        expect(Object.keys(grown)).toHaveLength(5);
        expect(cycleWorkCount(grown, 5)).toBe(2);
        expect(Object.keys(resizeCycle(grown, 2))).toEqual(['1', '2']);
        expect(rotateCycle({ 1: hours, 2: off }, 2, 1)).toEqual({ 1: off, 2: hours });
    });

    it('accepts a whole cycle only', () => {
        expect(isCycleLength(2)).toBe(true);
        expect(isCycleLength(29)).toBe(false);
        expect(isCycleLength(1)).toBe(false);
        expect(wholeCycle({ 1: hours, 2: off }, 2)).toEqual({ 1: hours, 2: off });
        expect(wholeCycle({ 1: hours }, 2)).toBeNull();
        expect(wholeCycle({ 1: hours, 2: { intervals: [] } }, 2)).toBeNull();
        expect(wholeCycle(null, 2)).toBeNull();
    });
});
