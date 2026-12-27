import {
    byPage,
    firstPlates,
    homeDayNote,
    homeDays,
    homeRow,
    homeRows,
    joinAvailability,
    nearestDayKind,
    opensOnTomorrow,
    ownHomeDay,
    parseHomeDay,
    salonTime,
    type HomeSalon,
    type PlateTimes,
    type PlateTimesAnswer,
} from './homePlates';

// 2026-12-08 15:00 in Bishkek (UTC+6).
const NOW = new Date('2026-12-08T09:00:00Z');
const TODAY = '2026-12-08';
const TOMORROW = '2026-12-09';

function salon(id: string, extra: Partial<HomeSalon> = {}): HomeSalon {
    return {
        id, slug: id, name: id, address: null, kind: null, review_avg: null, review_count: 0, liveQueue: false,
        branches: [{ id: `${id}-b`, name: 'Центр', address: `${id} street` }], ...extra,
    };
}

function free(id: string, startAt: string | null, day = TODAY, status: 'ok' | 'unavailable' = 'ok'): PlateTimes {
    const branchId = `${id}-b`;
    return {
        bizId: id,
        tz: 'Asia/Bishkek',
        hasPromotion: false,
        nearest: startAt ? { branchId, day, startAt } : null,
        branches: [{ branchId, status }],
    };
}

const response = (businesses: PlateTimes[], day = TODAY): PlateTimesAnswer => ({ day, businesses });

describe('the day', () => {
    test('today by default; tomorrow by word or date; a date within 14 days; anything else is today', () => {
        expect(parseHomeDay(null, NOW)).toEqual({ kind: 'today', day: TODAY });
        expect(parseHomeDay('tomorrow', NOW)).toEqual({ kind: 'tomorrow', day: TOMORROW });
        expect(parseHomeDay(TOMORROW, NOW)).toEqual({ kind: 'tomorrow', day: TOMORROW });
        expect(parseHomeDay('2026-12-11', NOW)).toEqual({ kind: 'other', day: '2026-12-11' });
        expect(parseHomeDay('2026-12-21', NOW)).toEqual({ kind: 'other', day: '2026-12-21' });
        for (const wrong of ['2026-12-22', '2026-12-07', '2026-02-30', 'вчера']) expect(parseHomeDay(wrong, NOW).kind).toBe('today');
    });

    test('today is the Bishkek date, not UTC', () => {
        // 20:30 UTC on the 8th is 02:30 on the 9th in Bishkek.
        expect(parseHomeDay(null, new Date('2026-12-08T20:30:00Z')).day).toBe(TOMORROW);
        expect(homeDays(NOW)).toHaveLength(14);
        expect(homeDays(NOW)[13]).toBe('2026-12-21');
    });

    test('the word under a nearest time', () => {
        expect(nearestDayKind(TODAY, NOW)).toBe('today');
        expect(nearestDayKind(TOMORROW, NOW)).toBe('tomorrow');
        expect(nearestDayKind('2026-12-11', NOW)).toBe('date');
    });

    test('the day the list stands on by itself', () => {
        expect(ownHomeDay(false, TODAY)).toEqual({ kind: 'today', day: TODAY });
        expect(ownHomeDay(true, TODAY)).toEqual({ kind: 'tomorrow', day: TOMORROW });
    });
});

describe('the order of the plates', () => {
    const ids = (rows: ReturnType<typeof homeRows>) => rows.map((row) => row.salon.id);
    const salons = ['none', 'late', 'unknown', 'early', 'friday', 'tomorrow'].map((id) => salon(id));
    const answer = response([
        free('late', '2026-12-08T12:00:00Z'), free('early', '2026-12-08T10:00:00Z'), free('none', null),
        free('friday', '2026-12-11T03:00:00Z', '2026-12-11'), free('tomorrow', '2026-12-09T03:00:00Z', TOMORROW),
    ]);

    test('the nearest start first, then not known, then nothing in 14 days', () => {
        expect(ids(homeRows(salons, answer))).toEqual(['early', 'late', 'tomorrow', 'friday', 'unknown', 'none']);
    });

    test('favorites come before everybody, in the same order among themselves', () => {
        expect(ids(homeRows(salons, answer, new Set(['none-b', 'friday-b'])))).toEqual(['friday', 'none', 'early', 'late', 'tomorrow', 'unknown']);
    });

    test('without an answer the order of the catalogue stays', () => {
        expect(ids(homeRows(salons, null))).toEqual(salons.map(({ id }) => id));
        expect(homeRows(salons, null).every((row) => row.time.kind === 'unknown')).toBe(true);
    });

    test('a place of the second page never comes above the first page', () => {
        const many = Array.from({ length: 21 }, (_, index) => salon(`s${index}`));
        const rows = homeRows(many, response([free('s20', '2026-12-08T09:15:00Z'), free('s3', '2026-12-08T10:00:00Z')]));
        expect(rows[0].salon.id).toBe('s3');
        expect(rows[20].salon.id).toBe('s20');
        expect(byPage(many).map((page) => page.length)).toEqual([20, 1]);
    });

    test('nothing in 14 days only when every branch answered', () => {
        expect(salonTime(free('x', null)).kind).toBe('none');
        expect(salonTime(free('x', null, TODAY, 'unavailable')).kind).toBe('unknown');
        expect(salonTime({ ...free('x', null), branches: [] as never }).kind).toBe('unknown');
        expect(salonTime(undefined).kind).toBe('unknown');
    });

    test('so few are simply shown, more of them by seven', () => {
        expect([1, 12, 13, 45].map(firstPlates)).toEqual([12, 12, 7, 7]);
    });
});

describe('a plate', () => {
    const two = salon('two', { branches: [{ id: 'a', name: 'А', address: 'first' }, { id: 'b', name: 'Б', address: 'second' }] });
    const times: PlateTimes = {
        ...free('two', null), hasPromotion: true, nearest: { branchId: 'b', day: TOMORROW, startAt: '2026-12-09T03:00:00Z' },
        branches: [{ branchId: 'a', status: 'ok', hasPromotion: true }, { branchId: 'b', status: 'ok', hasPromotion: false }],
    };

    test('speaks for the branch of its nearest time, «Акция» included', () => {
        const row = homeRow(two, times);
        expect(row.branch?.address).toBe('second');
        expect(row.hasPromotion).toBe(false);
    });

    test('is a favorite when any of its branches is saved', () => {
        expect(homeRow(two, times, new Set(['a'])).favorite).toBe(true);
        expect(homeRow(two, times, new Set(['c'])).favorite).toBe(false);
    });
});

describe('late in the evening', () => {
    const tomorrow = free('a', '2026-12-09T03:00:00Z', TOMORROW);

    test('the page opens on tomorrow when today is over everywhere and tomorrow is not', () => {
        expect(opensOnTomorrow(response([tomorrow, free('b', null)]), TODAY)).toBe(true);
        expect(opensOnTomorrow(response([tomorrow, free('b', '2026-12-08T12:00:00Z')]), TODAY)).toBe(false);
        // The next free day is a later one: the plates say which.
        expect(opensOnTomorrow(response([free('a', '2026-12-11T03:00:00Z', '2026-12-11')]), TODAY)).toBe(false);
        // Not everything was read, or it is the answer of another day.
        expect(opensOnTomorrow(response([tomorrow, free('b', null, TODAY, 'unavailable')]), TODAY)).toBe(false);
        expect(opensOnTomorrow(response([tomorrow], TOMORROW), TODAY)).toBe(false);
        expect(opensOnTomorrow(null, TODAY)).toBe(false);
    });

    test('the line above the plates tells only what is known', () => {
        const note = (businesses: PlateTimes[], shownDay: string, chosen: string | null) =>
            homeDayNote({ response: response(businesses), shownDay, chosen: chosen ? parseHomeDay(chosen, NOW) : null, today: TODAY });
        expect(note([tomorrow], TOMORROW, null)).toBe('tomorrowInstead');
        expect(note([tomorrow], TOMORROW, 'tomorrow')).toBeNull();
        expect(note([tomorrow], TODAY, 'today')).toBe('noneToday');
        expect(note([tomorrow], '2026-12-10', '2026-12-10')).toBe('noneThatDay');
        // Nobody has anything in 14 days, or somebody could not be read: every plate says it for itself.
        expect(note([free('a', null)], TODAY, null)).toBeNull();
        expect(note([tomorrow, free('b', null, TODAY, 'unavailable')], TODAY, null)).toBeNull();
        expect(homeDayNote({ response: null, shownDay: TODAY, chosen: null, today: TODAY })).toBeNull();
    });
});

describe('the answers of several pages', () => {
    test('what failed leaves its places without a time', () => {
        const parts = [response([free('a', null)]), null, undefined, response([free('b', null)])];
        expect(joinAvailability(parts)?.businesses.map(({ bizId }) => bizId)).toEqual(['a', 'b']);
        expect(joinAvailability([null, null])).toBeNull();
    });
});
