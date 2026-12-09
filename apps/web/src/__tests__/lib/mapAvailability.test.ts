import { branchAvailabilityMap, mapAvailabilityUrl, mapBusinessChunks } from '@/app/map/mapAvailability';
import type { AvailabilityResponse } from '@/lib/publicAvailability';

describe('map availability (W6, package S3 on /map)', () => {
    it('asks for the distinct businesses, sorted, at most 20 per request', () => {
        const branches = Array.from({ length: 45 }, (_, index) => ({ businessId: `biz-${String(44 - (index % 23)).padStart(2, '0')}` }));
        const chunks = mapBusinessChunks([...branches, { businessId: '' }]);
        expect(chunks.map((chunk) => chunk.length)).toEqual([20, 3]);
        expect(chunks.flat()).toEqual([...chunks.flat()].sort());
        expect(new Set(chunks.flat()).size).toBe(23);
        expect(mapBusinessChunks([])).toEqual([]);
    });

    it('builds the S3 url with today and the audience', () => {
        expect(mapAvailabilityUrl(['a', 'b'], '2026-12-09', 'women')).toBe('/api/public/availability?day=2026-12-09&biz=a%2Cb&audience=women');
        expect(mapAvailabilityUrl(['a'], '2026-12-09', null)).toBe('/api/public/availability?day=2026-12-09&biz=a');
    });

    it('maps every computed branch to its nearest start; failed branches are missing', () => {
        const window = { start: '09:00', end: '21:00' };
        const answer: AvailabilityResponse = {
            day: '2026-12-09',
            generatedAt: '2026-12-09T00:00:00Z',
            businesses: [{
                bizId: 'biz', tz: 'Asia/Bishkek', hasPromotion: true, nearest: null,
                branches: [
                    { branchId: 'today', status: 'ok', hours: [], window, cellMin: 30, mask: '', freeCount: 2, nearest: { day: '2026-12-09', startAt: '2026-12-09T08:00:00Z' } },
                    { branchId: 'later', status: 'ok', hours: [], window, cellMin: 30, mask: '', freeCount: 0, nearest: { day: '2026-12-11', startAt: '2026-12-11T05:00:00Z' } },
                    { branchId: 'none', status: 'ok', hours: [], window, cellMin: 30, mask: '', freeCount: 0, nearest: null },
                    { branchId: 'failed', status: 'unavailable', hours: [], window },
                ],
            }],
        };
        const map = branchAvailabilityMap([answer, null], '2026-12-09');
        expect(map.get('today')).toEqual({ nearest: { kind: 'time', startAt: '2026-12-09T08:00:00Z', day: '2026-12-09', tz: 'Asia/Bishkek' }, hasPromotion: true, freeToday: true });
        expect(map.get('later')?.freeToday).toBe(false);
        expect(map.get('none')).toEqual({ nearest: { kind: 'none' }, hasPromotion: true, freeToday: false });
        expect(map.has('failed')).toBe(false);
    });
});
