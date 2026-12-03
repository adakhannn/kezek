import { bishkekToday, cityFromCoordinates, isRankingCity, isSpecialtySlug, isValidPeriodStart, lastFinishedPeriods, rankingBadgeTier } from './rankings';

describe('master rankings helpers (docs/RATINGS_V2.md §3)', () => {
    test('badge tiers', () => {
        expect([1, 2, 3, 4, 10].map(rankingBadgeTier)).toEqual(['top1', 'top3', 'top3', 'top10', 'top10']);
    });

    test('period starts: the first of a month, January for a year', () => {
        expect(isValidPeriodStart('month', '2026-11-01')).toBe(true);
        expect(isValidPeriodStart('month', '2026-11-02')).toBe(false);
        expect(isValidPeriodStart('month', '2026-13-01')).toBe(false);
        expect(isValidPeriodStart('year', '2026-01-01')).toBe(true);
        expect(isValidPeriodStart('year', '2026-02-01')).toBe(false);
        expect(isValidPeriodStart('month', 'x')).toBe(false);
    });

    test('the Bishkek calendar decides the last finished periods', () => {
        // 30 November 19:00 UTC is already 1 December in Bishkek.
        expect(bishkekToday(new Date('2026-11-30T19:00:00Z'))).toBe('2026-12-01');
        expect(lastFinishedPeriods(new Date('2026-11-30T19:00:00Z'))).toEqual({ month: '2026-11-01', year: '2025-01-01' });
        expect(lastFinishedPeriods(new Date('2027-01-01T00:00:00Z'))).toEqual({ month: '2026-12-01', year: '2026-01-01' });
    });

    test('the city of a branch by its coordinates (40 km from the centre)', () => {
        expect(cityFromCoordinates(40.53, 72.8)).toBe('osh');
        expect(cityFromCoordinates(40.8, 72.33)).toBe('other'); // about 50 km from the centre of Osh
        expect(cityFromCoordinates(42.87, 74.59)).toBe('bishkek');
        expect(cityFromCoordinates(41.43, 75.99)).toBe('other');
        expect(cityFromCoordinates(null, 72.8)).toBeNull();
    });

    test('cities and specialties', () => {
        expect(isRankingCity('osh')).toBe(true);
        expect(isRankingCity('tokyo')).toBe(false);
        expect(isSpecialtySlug('brows_lashes')).toBe(true);
        expect(isSpecialtySlug('astronaut')).toBe(false);
    });
});
