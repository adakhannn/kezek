import {
    AVAILABILITY_CELL_MIN,
    AVAILABILITY_DEFAULT_WINDOW,
    AVAILABILITY_LOOKAHEAD_DAYS,
    dayCountWindows,
    ribbonStepsFor,
    availabilityWindowFromHours,
    buildAvailabilityMask,
    emptyDay,
    formatFreeRanges,
    freeRanges,
    hoursWithoutBreaks,
    localDayAndMinutes,
    nowTickPosition,
    type AvailabilityTextKey,
} from './availability';

const TZ = 'Asia/Bishkek'; // UTC+6, no DST
const DAY = '2026-12-09';
/** A business-local «HH:MM» on DAY as a UTC ISO string. */
const at = (time: string, day = DAY) => {
    const [h, m] = time.split(':').map(Number);
    const [y, mo, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1, d, h - 6, m)).toISOString();
};

const RU: Record<AvailabilityTextKey, string> = {
    'availability.free': 'Свободно {ranges}',
    'availability.more': 'и ещё {count}',
    'availability.none': 'Свободного времени нет',
};
const t = (key: AvailabilityTextKey) => RU[key];

describe('availability constants', () => {
    it('match the direction C contract', () => {
        expect(AVAILABILITY_CELL_MIN).toBe(30);
        expect(AVAILABILITY_LOOKAHEAD_DAYS).toBe(14);
        expect(AVAILABILITY_DEFAULT_WINDOW).toEqual({ start: '09:00', end: '21:00' });
    });
});

describe('localDayAndMinutes', () => {
    it('reads the business-local day and time in Asia/Bishkek all year (no DST)', () => {
        expect(localDayAndMinutes('2026-12-08T18:30:00Z', TZ)).toEqual({ day: '2026-12-09', minutes: 30 });
        expect(localDayAndMinutes('2026-06-15T03:00:00Z', TZ)).toEqual({ day: '2026-06-15', minutes: 9 * 60 });
        expect(localDayAndMinutes('2026-03-29T03:00:00Z', TZ)).toEqual({ day: '2026-03-29', minutes: 9 * 60 });
        expect(localDayAndMinutes('not a date', TZ)).toBeNull();
    });
});

describe('availabilityWindowFromHours', () => {
    it('rounds the hours out to whole hours', () => {
        expect(availabilityWindowFromHours([{ start: '09:30', end: '19:45' }])).toEqual({ start: '09:00', end: '20:00' });
        expect(availabilityWindowFromHours([{ start: '10:00', end: '14:00' }, { start: '15:00', end: '20:30' }]))
            .toEqual({ start: '10:00', end: '21:00' });
    });

    it('falls back to 09:00–21:00 without hours', () => {
        expect(availabilityWindowFromHours([])).toEqual({ start: '09:00', end: '21:00' });
        expect(availabilityWindowFromHours(null)).toEqual({ start: '09:00', end: '21:00' });
        expect(availabilityWindowFromHours([{ start: 'xx', end: '10:00' }])).toEqual({ start: '09:00', end: '21:00' });
    });

    it('is at least 4 hours long and never leaves out a working hour', () => {
        expect(availabilityWindowFromHours([{ start: '10:00', end: '12:00' }])).toEqual({ start: '10:00', end: '14:00' });
        expect(availabilityWindowFromHours([{ start: '22:00', end: '23:30' }])).toEqual({ start: '20:00', end: '24:00' });
        expect(availabilityWindowFromHours([{ start: '06:00', end: '23:30' }])).toEqual({ start: '06:00', end: '24:00' });
        expect(availabilityWindowFromHours([{ start: '00:00', end: '23:59' }])).toEqual({ start: '00:00', end: '24:00' });
    });
});

describe('buildAvailabilityMask', () => {
    const window = { start: '09:00', end: '13:00' }; // 8 cells

    it('marks a cell when a start falls in [cell start, cell end)', () => {
        expect(buildAvailabilityMask([at('09:00'), at('09:15'), at('10:30'), at('12:59')], window, DAY, TZ)).toBe('10010001');
    });

    it('puts a start exactly on a boundary into the later cell', () => {
        expect(buildAvailabilityMask([at('09:30')], window, DAY, TZ)).toBe('01000000');
    });

    it('ignores starts at the window end, before it, and on other days', () => {
        expect(buildAvailabilityMask([at('13:00'), at('08:45'), at('09:00', '2026-12-10')], window, DAY, TZ)).toBe('00000000');
    });

    it('covers 8 and 32 cells', () => {
        expect(buildAvailabilityMask([], window, DAY, TZ)).toHaveLength(8);
        const wide = { start: '06:00', end: '22:00' };
        const mask = buildAvailabilityMask([at('06:00'), at('21:45')], wide, DAY, TZ);
        expect(mask).toHaveLength(32);
        expect(mask[0]).toBe('1');
        expect(mask[31]).toBe('1');
    });

    it('shows the evening of a branch open round the clock', () => {
        const day = availabilityWindowFromHours([{ start: '00:00', end: '24:00' }]);
        const mask = buildAvailabilityMask([at('18:30'), at('23:45')], day, DAY, TZ);
        expect(mask).toHaveLength(48);
        expect(freeRanges(mask, day)).toEqual([{ start: '18:30', end: '19:00' }, { start: '23:30', end: '24:00' }]);
    });

    it('returns an empty mask for a malformed window', () => {
        expect(buildAvailabilityMask([at('10:00')], { start: '12:00', end: '10:00' }, DAY, TZ)).toBe('');
    });
});

describe('freeRanges', () => {
    const window = { start: '09:00', end: '13:00' };

    it('merges consecutive free cells; a range ends where its last cell ends', () => {
        expect(freeRanges('11001101', window)).toEqual([
            { start: '09:00', end: '10:00' },
            { start: '11:00', end: '12:00' },
            { start: '12:30', end: '13:00' },
        ]);
    });

    it('handles empty and full masks', () => {
        expect(freeRanges('00000000', window)).toEqual([]);
        expect(freeRanges('11111111', window)).toEqual([{ start: '09:00', end: '13:00' }]);
    });
});

describe('formatFreeRanges', () => {
    const r = (start: string, end: string) => ({ start, end });

    it('lists up to three ranges with en dashes', () => {
        expect(formatFreeRanges([r('14:00', '16:00'), r('17:00', '19:00')], t)).toBe('Свободно 14:00–16:00, 17:00–19:00');
    });

    it('adds «и ещё N» past the maximum', () => {
        const ranges = [r('09:00', '10:00'), r('11:00', '12:00'), r('13:00', '14:00'), r('15:00', '16:00'), r('17:00', '18:00')];
        expect(formatFreeRanges(ranges, t)).toBe('Свободно 09:00–10:00, 11:00–12:00, 13:00–14:00 и ещё 2');
        expect(formatFreeRanges(ranges, t, 4)).toBe('Свободно 09:00–10:00, 11:00–12:00, 13:00–14:00, 15:00–16:00 и ещё 1');
    });

    it('says there is no free time', () => {
        expect(formatFreeRanges([], t)).toBe('Свободного времени нет');
    });
});

describe('emptyDay', () => {
    const days = (...states: string[]) => new Map(states.map((state, index) => [`2026-12-${10 + index}`, { state }]));

    it('names the reason and the nearest day with free time: after the chosen one, else before it', () => {
        expect(emptyDay(days('open', 'off', 'full', 'open'), '2026-12-11')).toEqual({ reason: 'off', nearest: '2026-12-13' });
        expect(emptyDay(days('open', 'open', 'full', 'off'), '2026-12-12')).toEqual({ reason: 'full', nearest: '2026-12-11' });
        expect(emptyDay(days('full', 'off', 'full'), '2026-12-10')).toEqual({ reason: 'full', nearest: null });
        expect(emptyDay(days('open', 'open'), '2026-12-10')).toEqual({ reason: null, nearest: '2026-12-11' });
    });

    it('says nothing without an answer, past the days it covers, and about a master the site never offers', () => {
        const unknown = { reason: null, nearest: null };
        expect(emptyDay(null, '2026-12-10')).toEqual(unknown);
        expect(emptyDay(days('open', 'open'), '2027-02-01')).toEqual(unknown);
        expect(emptyDay(days('off', 'off', 'off'), '2026-12-10')).toEqual(unknown);
    });
});

describe('hoursWithoutBreaks', () => {
    const day = [{ start: '09:00', end: '20:00' }];

    it('splits the day at every break', () => {
        expect(hoursWithoutBreaks(day, [])).toEqual(day);
        expect(hoursWithoutBreaks(day, [{ start: '13:00', end: '14:00' }])).toEqual([{ start: '09:00', end: '13:00' }, { start: '14:00', end: '20:00' }]);
        expect(hoursWithoutBreaks(day, [{ start: '12:00', end: '12:30' }, { start: '16:00', end: '16:30' }])).toEqual([
            { start: '09:00', end: '12:00' }, { start: '12:30', end: '16:00' }, { start: '16:30', end: '20:00' },
        ]);
    });

    it('a break at the edge shortens the day, one outside changes nothing, one over all of it closes the day', () => {
        expect(hoursWithoutBreaks(day, [{ start: '09:00', end: '10:00' }])).toEqual([{ start: '10:00', end: '20:00' }]);
        expect(hoursWithoutBreaks(day, [{ start: '19:00', end: '21:00' }])).toEqual([{ start: '09:00', end: '19:00' }]);
        expect(hoursWithoutBreaks(day, [{ start: '20:00', end: '21:00' }])).toEqual(day);
        expect(hoursWithoutBreaks(day, [{ start: '08:00', end: '21:00' }])).toEqual([]);
        expect(hoursWithoutBreaks([], [{ start: '13:00', end: '14:00' }])).toEqual([]);
    });
});

describe('nowTickPosition', () => {
    const window = { start: '09:00', end: '21:00' };

    it('places the tick inside the window today', () => {
        expect(nowTickPosition(window, DAY, TZ, new Date(at('15:00')))).toBeCloseTo(0.5);
        expect(nowTickPosition(window, DAY, TZ, new Date(at('09:00')))).toBe(0);
    });

    it('is null on another day or outside the window', () => {
        expect(nowTickPosition(window, '2026-12-10', TZ, new Date(at('15:00')))).toBeNull();
        expect(nowTickPosition(window, DAY, TZ, new Date(at('08:59')))).toBeNull();
        expect(nowTickPosition(window, DAY, TZ, new Date(at('21:01')))).toBeNull();
    });
});

describe('the day ribbon grows by two weeks', () => {
    const days = Array.from({ length: 61 }, (_, index) => new Date(Date.UTC(2027, 0, 2 + index)).toISOString().slice(0, 10));

    it('opens the weeks of a carried day', () => {
        expect([0, 13, 14, 60].map((index) => ribbonStepsFor(days, days[index]))).toEqual([1, 1, 2, 5]);
        expect([null, '', '2026-12-31', '2027-06-01'].map((day) => ribbonStepsFor(days, day))).toEqual([1, 1, 1, 1]);
    });

    it('asks for at most two weeks at a time', () => {
        expect(dayCountWindows('2027-01-02', 14)).toEqual([{ from: '2027-01-02', days: 14 }]);
        expect(dayCountWindows('2027-01-02', 33)).toEqual([
            { from: '2027-01-02', days: 14 }, { from: '2027-01-16', days: 14 }, { from: '2027-01-30', days: 5 },
        ]);
        expect(dayCountWindows('bad', 14)).toEqual([]);
    });
});
