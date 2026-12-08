import {
    availabilityUrl,
    homeDays,
    homeHref,
    homeRow,
    nearestDayKind,
    parseHomeDay,
    parseHomeSpecialty,
    pushRecentSearch,
    salonRowHref,
    salonTime,
    splitHomeSections,
    type HomeSalon,
} from '@/app/_components/home/homeModel';
import type { AvailabilityResponse, BusinessAvailability } from '@/lib/publicAvailability';

// 2026-12-08 15:00 in Bishkek (UTC+6).
const NOW = new Date('2026-12-08T09:00:00Z');
const TODAY = '2026-12-08';

function salon(id: string, extra: Partial<HomeSalon> = {}): HomeSalon {
    return { id, slug: id, name: id, address: null, review_avg: null, review_count: 0, branches: [{ id: `${id}-b`, name: 'Центр', address: `${id} street` }], ...extra };
}

function free(id: string, startAt: string, day = TODAY, extra: Partial<BusinessAvailability> = {}): BusinessAvailability {
    const branchId = `${id}-b`;
    const onDay = day === TODAY;
    return {
        bizId: id,
        tz: 'Asia/Bishkek',
        hasPromotion: false,
        nearest: { branchId, day, startAt },
        branches: [{
            branchId,
            status: 'ok',
            hours: [{ start: '09:00', end: '21:00' }],
            window: { start: '09:00', end: '21:00' },
            cellMin: 30,
            mask: onDay ? '000000000000110000000000' : '0'.repeat(24),
            freeCount: onDay ? 2 : 0,
            nearest: { day, startAt },
        }],
        ...extra,
    };
}

function response(businesses: BusinessAvailability[]): AvailabilityResponse {
    return { day: TODAY, generatedAt: NOW.toISOString(), businesses };
}

describe('home day', () => {
    test('today by default; tomorrow by word or date; a date within 14 days; anything else is today', () => {
        expect(parseHomeDay(null, NOW)).toEqual({ kind: 'today', day: TODAY });
        expect(parseHomeDay('tomorrow', NOW)).toEqual({ kind: 'tomorrow', day: '2026-12-09' });
        expect(parseHomeDay('2026-12-09', NOW)).toEqual({ kind: 'tomorrow', day: '2026-12-09' });
        expect(parseHomeDay('2026-12-11', NOW)).toEqual({ kind: 'other', day: '2026-12-11' });
        expect(parseHomeDay('2026-12-21', NOW)).toEqual({ kind: 'other', day: '2026-12-21' });
        expect(parseHomeDay('2026-12-22', NOW).kind).toBe('today');
        expect(parseHomeDay('2026-12-07', NOW).kind).toBe('today');
        expect(parseHomeDay('2026-02-30', NOW).kind).toBe('today');
    });

    test('today is the Bishkek date, not UTC', () => {
        // 20:30 UTC on the 8th is 02:30 on the 9th in Bishkek.
        expect(parseHomeDay(null, new Date('2026-12-08T20:30:00Z')).day).toBe('2026-12-09');
        expect(homeDays(NOW)).toHaveLength(14);
        expect(homeDays(NOW)[13]).toBe('2026-12-21');
    });

    test('the URL keeps only what differs from the default', () => {
        expect(homeHref({})).toBe('/');
        expect(homeHref({ specialty: 'nails', day: { kind: 'today', day: TODAY } })).toBe('/?s=nails');
        expect(homeHref({ day: { kind: 'tomorrow', day: '2026-12-09' }, q: ' стрижка ' })).toBe('/?d=tomorrow&q=%D1%81%D1%82%D1%80%D0%B8%D0%B6%D0%BA%D0%B0');
        expect(homeHref({ day: { kind: 'other', day: '2026-12-11' } })).toBe('/?d=2026-12-11');
    });

    test('a tile slug: `s` first, then the S5 `specialty`; `other` and unknown values are ignored', () => {
        expect(parseHomeSpecialty('nails', 'hair')).toBe('nails');
        expect(parseHomeSpecialty(undefined, 'hair')).toBe('hair');
        expect(parseHomeSpecialty('other')).toBeNull();
        expect(parseHomeSpecialty('kids')).toBeNull();
    });

    test('the word under a nearest time', () => {
        expect(nearestDayKind(TODAY, NOW)).toBe('today');
        expect(nearestDayKind('2026-12-09', NOW)).toBe('tomorrow');
        expect(nearestDayKind('2026-12-11', NOW)).toBe('date');
    });
});

describe('sections', () => {
    test('«Свободно» by the earliest start that day; «Позже» by the nearest start, then unknown, then nothing in 14 days', () => {
        const salons = ['late', 'early', 'none', 'unknown', 'friday', 'tomorrow'].map((id) => salon(id));
        const sections = splitHomeSections(salons, response([
            free('late', '2026-12-08T12:00:00Z'),
            free('early', '2026-12-08T10:00:00Z'),
            { bizId: 'none', tz: 'Asia/Bishkek', hasPromotion: false, nearest: null, branches: [] as never },
            free('friday', '2026-12-11T03:00:00Z', '2026-12-11'),
            free('tomorrow', '2026-12-09T03:00:00Z', '2026-12-09'),
        ]), TODAY);
        if (sections.kind !== 'split') throw new Error('expected split');
        expect(sections.free.map((row) => row.salon.id)).toEqual(['early', 'late']);
        // «none» has no branches in the answer, so its state is unknown, not «no places».
        expect(sections.later.map((row) => row.salon.id)).toEqual(['tomorrow', 'friday', 'none', 'unknown']);
    });

    test('a failed answer gives one plain list in catalogue order', () => {
        const sections = splitHomeSections([salon('a'), salon('b')], null, TODAY);
        expect(sections.kind).toBe('plain');
        if (sections.kind === 'plain') expect(sections.rows.map((row) => row.time.kind)).toEqual(['unknown', 'unknown']);
    });

    test('nothing in 14 days only when every branch answered; a failed branch never claims «no places»', () => {
        const ok = free('x', '2026-12-08T10:00:00Z');
        const okBranch = ok.branches[0];
        expect(salonTime({ ...ok, nearest: null }, TODAY).kind).toBe('none');
        expect(salonTime({ ...ok, nearest: null, branches: [okBranch, { branchId: 'y', status: 'unavailable', hours: [], window: okBranch.window }] }, TODAY).kind).toBe('unknown');
        expect(salonTime(undefined, TODAY).kind).toBe('unknown');
    });

    test('the strip only when the nearest time is on the chosen day', () => {
        const today = salonTime(free('x', '2026-12-08T10:00:00Z'), TODAY);
        const later = salonTime(free('x', '2026-12-09T03:00:00Z', '2026-12-09'), TODAY);
        expect(today.kind === 'nearest' && today.strip?.mask).toBeTruthy();
        expect(later.kind === 'nearest' && later.strip).toBeNull();
    });

    test('the row speaks for the branch of its nearest time and links there with the tile and the day', () => {
        const two = salon('two', { branches: [{ id: 'a', name: 'А', address: 'first' }, { id: 'b', name: 'Б', address: 'second' }] });
        const availability: BusinessAvailability = { ...free('two', '2026-12-09T03:00:00Z', '2026-12-09'), nearest: { branchId: 'b', day: '2026-12-09', startAt: '2026-12-09T03:00:00Z' } };
        const row = homeRow(two, availability, TODAY);
        expect(row.branch?.address).toBe('second');
        // Not free on the chosen day: the link carries the day of its nearest time.
        expect(salonRowHref(row, 'nails', TODAY)).toBe('/b/two?branch=b&s=nails&d=2026-12-09');
        expect(salonRowHref(homeRow(salon('one'), undefined, TODAY), null, TODAY)).toBe('/b/one?branch=one-b&d=2026-12-08');
    });
});

test('the availability request has sorted ids (one CDN cache key) and only the filters that are set', () => {
    expect(availabilityUrl({ ids: [], day: TODAY, specialty: null, audience: null })).toBeNull();
    expect(availabilityUrl({ ids: ['b', 'a'], day: TODAY, specialty: 'nails', audience: 'women' }))
        .toBe('/api/public/availability?day=2026-12-08&biz=a%2Cb&specialty=nails&audience=women');
});

test('recent searches: newest first, no duplicates, five at most', () => {
    expect(pushRecentSearch(['a', 'B', 'c', 'd', 'e'], 'b')).toEqual(['b', 'a', 'c', 'd', 'e']);
    expect(pushRecentSearch(['a', 'b', 'c', 'd', 'e'], 'f')).toEqual(['f', 'a', 'b', 'c', 'd']);
    expect(pushRecentSearch(['a'], '  ')).toEqual(['a']);
});
