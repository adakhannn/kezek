/** The filters in the address of the home page and its links. The rules the app follows too are tested beside them (packages/shared-client). */
import {
    availabilityUrl,
    chosenHomeDay,
    homeDayParam,
    homeHref,
    homeRow,
    parseHomeKind,
    parseHomeSpecialty,
    salonRowHref,
    type HomeSalon,
} from '@/app/_components/home/homeModel';

// 2026-12-08 15:00 in Bishkek (UTC+6).
const NOW = new Date('2026-12-08T09:00:00Z');
const TODAY = '2026-12-08';
const TOMORROW = '2026-12-09';

describe('the day in the address', () => {
    test('only a day somebody named is a chosen one: without it the page may go on to tomorrow', () => {
        expect(chosenHomeDay(null, NOW)).toBeNull();
        expect(chosenHomeDay('2026-12-07', NOW)).toBeNull();
        expect(chosenHomeDay('today', NOW)).toEqual({ kind: 'today', day: TODAY });
        expect(chosenHomeDay('tomorrow', NOW)).toEqual({ kind: 'tomorrow', day: TOMORROW });
        for (const value of ['today', 'tomorrow', '2026-12-11']) expect(homeDayParam(chosenHomeDay(value, NOW)!)).toBe(value);
    });
});

describe('the address', () => {
    test('holds only what was chosen', () => {
        expect(homeHref({})).toBe('/');
        expect(homeHref({ cat: 'massazh', day: { kind: 'tomorrow', day: TOMORROW }, q: ' стрижка ', page: 1 }))
            .toBe(`/?cat=massazh&d=tomorrow&q=${encodeURIComponent('стрижка')}`);
        expect(homeHref({ specialty: 'nails', day: { kind: 'other', day: '2026-12-11' }, page: 3 })).toBe('/?s=nails&d=2026-12-11&page=3');
        expect(homeHref({ day: { kind: 'today', day: TODAY } })).toBe('/?d=today');
    });

    test('a kind of service is a slug; a specialty of an old link: `s` first, then `specialty`', () => {
        expect(parseHomeKind(' massazh ')).toBe('massazh');
        for (const wrong of [undefined, '', 'два слова', '../x', 'a'.repeat(101)]) expect(parseHomeKind(wrong)).toBeNull();
        expect(parseHomeSpecialty('nails', 'hair')).toBe('nails');
        expect(parseHomeSpecialty(undefined, 'hair')).toBe('hair');
        for (const wrong of ['other', 'kids']) expect(parseHomeSpecialty(wrong)).toBeNull();
    });
});

describe('the link of a plate', () => {
    const salon: HomeSalon = {
        id: 'two', slug: 'two', name: 'Два', address: null, kind: null, review_avg: null, review_count: 0, liveQueue: false,
        branches: [{ id: 'a', name: 'А', address: 'first' }, { id: 'b', name: 'Б', address: 'second' }],
    };

    test('leads to the branch of the nearest time on that day; without a time to the first branch on the day of the list', () => {
        const row = homeRow(salon, {
            bizId: 'two', tz: 'Asia/Bishkek', hasPromotion: false, nearest: { branchId: 'b', day: TOMORROW, startAt: '2026-12-09T03:00:00Z' },
            branches: [{ branchId: 'a', status: 'ok' }, { branchId: 'b', status: 'ok' }],
        });
        expect(salonRowHref(row, 'nails', TODAY)).toBe('/b/two?branch=b&s=nails&d=2026-12-09');
        expect(salonRowHref(homeRow(salon, undefined), null, TODAY)).toBe('/b/two?branch=a&d=2026-12-08');
    });
});

describe('the request of free time', () => {
    test('sorted ids (one CDN cache key) and only the filters that are set', () => {
        expect(availabilityUrl({ ids: [], day: TODAY, specialty: null, audience: null })).toBeNull();
        expect(availabilityUrl({ ids: ['b', 'a'], day: TODAY, specialty: 'nails', audience: 'women' }))
            .toBe('/api/public/availability?day=2026-12-08&biz=a%2Cb&specialty=nails&audience=women');
    });
});
