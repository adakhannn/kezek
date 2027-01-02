import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import {
    dayCountsUrl,
    dayHeading,
    dayStripItems,
    durationText,
    freeCountText,
    monthCaption,
    nearestOpenDay,
    nothingInRibbon,
    openingDay,
    parseDayCounts,
    salonPageHref,
    type DayCount,
} from '@/app/b/[slug]/flow/timeStepModel';

// «Время» of direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §3.6, §5.3): the same rules as the app's
// apps/mobile/src/screens/booking/timeStepModel.ts.

const dictionaries = { ru, ky, en } as const;
const tFor = (locale: keyof typeof dictionaries) => (key: string, fallback?: string) => dictionaries[locale][key] ?? fallback ?? key;
const dates = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
const window = { start: '09:00', end: '21:00' };
const open = (count: number): DayCount => ({ state: 'open', count, window });
const full: DayCount = { state: 'full', count: 0, window };
const off: DayCount = { state: 'off', count: 0, window: null };

test('the S4 request: services sorted, no master for «Любой мастер»', () => {
    expect(dayCountsUrl({ branchId: 'b', serviceIds: ['z', 'a'], staffId: null, from: '2026-12-09', days: 14 }))
        .toBe('/api/public/availability/days?branch=b&service=a&service=z&from=2026-12-09&days=14');
    expect(dayCountsUrl({ branchId: 'b', serviceIds: ['a'], staffId: 'm', from: '2026-12-09', days: 14 })).toContain('&staff=m&');
});

test('the S4 answer: days by date, malformed days left out, a wrong envelope is a failure', () => {
    const counts = parseDayCounts({ ok: true, data: { days: [
        { day: '2026-12-09', state: 'open', count: 5, window: { start: '10:00', end: '20:00' } },
        { day: '2026-12-10', state: 'off', count: 0, window: null },
        { day: '2026-12-11', state: 'weird', count: 1 },
        { state: 'open', count: 1 },
    ] } });
    expect([...counts.keys()]).toEqual(['2026-12-09', '2026-12-10']);
    expect(counts.get('2026-12-09')).toEqual({ state: 'open', count: 5, window: { start: '10:00', end: '20:00' } });
    expect(() => parseDayCounts({ ok: false })).toThrow();
});

test('the ribbon opens on the carried day when it has free time, else on the first that has', () => {
    const counts = new Map([[dates[0], full], [dates[1], off], [dates[2], open(2)], [dates[3], open(4)]]);
    expect(openingDay(dates, dates[3], counts)).toBeNull();
    expect(openingDay(dates, dates[0], counts)).toBe(dates[2]);
    expect(openingDay(dates, '2027-01-01', counts)).toBe(dates[2]);
    expect(openingDay([...dates, '2027-01-20'], '2027-01-20', counts)).toBeNull(); // weeks that were not read: the choice stays
    // Nothing open: the carried day stays, or today.
    const none = new Map(dates.map((day) => [day, full] as const));
    expect(openingDay(dates, dates[1], none)).toBeNull();
    expect(openingDay(dates, null, none)).toBe(dates[0]);
});

test('the nearest open day after an empty one; nothing in two weeks', () => {
    const counts = new Map([[dates[0], open(1)], [dates[1], full], [dates[2], full], [dates[3], open(3)]]);
    expect(nearestOpenDay(dates, dates[1], counts)).toBe(dates[3]);
    expect(nearestOpenDay(dates, dates[3], counts)).toBe(dates[0]);
    expect(nothingInRibbon(dates, counts)).toBe(false);
    expect(nothingInRibbon(dates, new Map(dates.map((day) => [day, off] as const)))).toBe(true);
    // Unknown counts never claim «nothing».
    expect(nothingInRibbon(dates, null)).toBe(false);
    expect(nothingInRibbon(dates, new Map([[dates[0], full]]))).toBe(false);
});

test.each([
    ['ru', 'Декабрь', 'Декабрь – январь', 'Среда, 9 декабря'],
    ['ky', 'Декабрь', 'Декабрь – январь', 'Шаршемби, 9-декабрь'],
    ['en', 'December', 'December – January', 'Wednesday, December 9'],
] as const)('the month caption and the day heading in %s', (locale, month, months, heading) => {
    expect(monthCaption(dates, locale)).toBe(month);
    expect(monthCaption(['2026-12-30', '2027-01-12'], locale)).toBe(months);
    expect(dayHeading('2026-12-09', locale)).toBe(heading);
});

test.each([
    ['ru', '45 мин', '1 ч', '1 ч 40 мин', '1 вариант', '12 вариантов'],
    ['en', '45 min', '1 h', '1 h 40 min', '1 free time', '12 free times'],
] as const)('durations and counts in %s', (locale, minutes, hour, mixed, one, many) => {
    const t = tFor(locale);
    expect(durationText(45, t)).toBe(minutes);
    expect(durationText(60, t)).toBe(hour);
    expect(durationText(100, t)).toBe(mixed);
    expect(freeCountText(1, locale, t)).toBe(one);
    expect(freeCountText(12, locale, t)).toBe(many);
});

test('the day chips: counts from S, the live count wins for the chosen day, days off without counts', () => {
    const t = tFor('ru');
    const counts = new Map([[dates[0], full], [dates[1], off], [dates[2], open(5)], [dates[3], open(4)]]);
    const items = dayStripItems({ dates, today: dates[0], locale: 'ru', t, counts, isDayOff: () => false, live: { day: dates[2], count: 3 } });
    expect(items.map((item) => [item.disabled, item.count])).toEqual([[true, undefined], [true, undefined], [false, 3], [false, 4]]);
    expect(items[0].ariaLabel).toBe('Сегодня, Ср, 9 декабря, нет свободного времени');
    expect(items[1].ariaLabel).toBe('Чт, 10 декабря, выходной');
    expect(items[2].ariaLabel).toBe('Пт, 11 декабря, 3 варианта времени');

    // A closed branch is said, not called a day off; an answer of an older server has no closure.
    const closed = parseDayCounts({ ok: true, data: { days: [{ day: dates[0], state: 'off', count: 0, closure: { until: dates[1], note: 'Ремонт' } }, { day: dates[1], state: 'open', count: 1, closure: { until: dates[1] } }] } });
    expect(closed.get(dates[0])?.closure).toEqual({ until: dates[1], note: 'Ремонт' });
    expect(closed.get(dates[1])).not.toHaveProperty('closure');
    const [closedDay] = dayStripItems({ dates: [dates[0]], today: dates[0], locale: 'ru', t, counts: closed, isDayOff: () => false, live: null });
    expect([closedDay.disabled, closedDay.ariaLabel]).toEqual([true, 'Сегодня, Ср, 9 декабря, филиал закрыт']);

    // Without counts: days off from the schedule, no bars except the chosen day's live count.
    const fallback = dayStripItems({ dates, today: dates[0], locale: 'ru', t, counts: null, isDayOff: (day) => day === dates[1], live: { day: dates[0], count: 1 } });
    expect(fallback.map((item) => [item.disabled, item.count])).toEqual([[false, 1], [true, undefined], [false, undefined], [false, undefined]]);
});

test('links back to the salon page: the choice preticked, or the services list', () => {
    expect(salonPageHref({ slug: 'test-biz', branchId: 'b1', serviceIds: ['s1', 's2'], staffId: 'any', day: '2026-12-10' }))
        .toBe('/b/test-biz?branch=b1&service=s1&service=s2&d=2026-12-10');
    expect(salonPageHref({ slug: 'test-biz', branchId: 'b1', serviceIds: ['s1'], staffId: 'm1' })).toBe('/b/test-biz?branch=b1&service=s1&staff=m1');
    expect(salonPageHref({ slug: 'test-biz', branchId: null, serviceIds: [], staffId: null, day: '2026-12-10' })).toBe('/b/test-biz#services');
});
