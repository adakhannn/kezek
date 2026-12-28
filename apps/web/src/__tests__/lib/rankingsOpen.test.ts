/**
 * Audit P2 (docs/AUDIT_2026-12-21.md): /top and «Индекс работы» open per city once at least 10 approved,
 * not opted-out businesses with reviews have an active branch there.
 */
import {
    TOP_MIN_BUSINESSES_WITH_REVIEWS,
    isBusinessInOpenRankingCity,
    openCitiesFromBranches,
    readOpenRankingCities,
    readOpenRankingCitiesUncached,
} from '@/lib/rankings/rankingsOpen';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('next/cache', () => ({ unstable_cache: (fn: () => unknown) => fn }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn() }));

type Result = { data: unknown; error: unknown };
type Call = { table: string; method: string; args: unknown[] };

function fakeDb(results: Record<string, Result>) {
    const calls: Call[] = [];
    const from = jest.fn((table: string) => {
        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'gt', 'not', 'in', 'limit']) {
            chain[method] = (...args: unknown[]) => {
                calls.push({ table, method, args });
                return chain;
            };
        }
        chain.then = (resolve: (value: Result) => unknown) => Promise.resolve(results[table] ?? { data: [], error: null }).then(resolve);
        return chain;
    });
    return { client: { from } as never, calls, from };
}

const ids = (count: number, prefix = 'b') => Array.from({ length: count }, (_, index) => `${prefix}${index}`);

const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
beforeEach(() => {
    jest.clearAllMocks();
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
});
afterAll(() => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
});

describe('openCitiesFromBranches', () => {
    it('counts distinct businesses per city, in RANKING_CITIES order', () => {
        const rows = [
            ...ids(10).map((biz_id) => ({ biz_id, city: 'bishkek' })),
            ...ids(9).map((biz_id) => ({ biz_id, city: 'osh' })),
            // A second branch of the same business does not count twice.
            { biz_id: 'b0', city: 'osh' },
            { biz_id: 'x', city: null },
            { biz_id: 'y', city: 'tokyo' },
        ];
        expect(TOP_MIN_BUSINESSES_WITH_REVIEWS).toBe(10);
        expect(openCitiesFromBranches(rows)).toEqual(['bishkek']);
        expect(openCitiesFromBranches([...rows, { biz_id: 'b9x', city: 'osh' }])).toEqual(['osh', 'bishkek']);
    });
});

describe('readOpenRankingCitiesUncached', () => {
    it('reads approved businesses of the catalogue with reviews, not opted out, then their active branches with a city', async () => {
        const db = fakeDb({
            businesses: { data: ids(12).map((id) => ({ id })), error: null },
            branches: { data: ids(12).map((biz_id) => ({ biz_id, city: 'osh' })), error: null },
        });
        await expect(readOpenRankingCitiesUncached(db.client)).resolves.toEqual(['osh']);
        expect(db.calls).toEqual(expect.arrayContaining([
            { table: 'businesses', method: 'eq', args: ['is_approved', true] },
            { table: 'businesses', method: 'eq', args: ['in_catalog', true] },
            { table: 'businesses', method: 'eq', args: ['ranking_opt_out', false] },
            { table: 'businesses', method: 'gt', args: ['review_count', 0] },
            { table: 'branches', method: 'eq', args: ['is_active', true] },
            { table: 'branches', method: 'in', args: ['biz_id', ids(12)] },
        ]));
    });

    it('fewer businesses with reviews than the threshold: nothing open, no branch read', async () => {
        const db = fakeDb({ businesses: { data: ids(9).map((id) => ({ id })), error: null } });
        await expect(readOpenRankingCitiesUncached(db.client)).resolves.toEqual([]);
        expect(db.from).not.toHaveBeenCalledWith('branches');
    });

    it('a failed read throws (never cached); the cached reader answers «nothing open»', async () => {
        const db = fakeDb({ businesses: { data: null, error: { message: 'boom' } } });
        await expect(readOpenRankingCitiesUncached(db.client)).rejects.toThrow('boom');
        jest.mocked(getServiceClient).mockReturnValue(db.client);
        await expect(readOpenRankingCities()).resolves.toEqual([]);
    });

    it('without the service key (smoke, previews) nothing is read and nothing is open, without an error log', async () => {
        delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        await expect(readOpenRankingCities()).resolves.toEqual([]);
        expect(getServiceClient).not.toHaveBeenCalled();
        expect(jest.requireMock('@/lib/log').logError).not.toHaveBeenCalled();
    });
});

describe('isBusinessInOpenRankingCity', () => {
    it('false without an open city, without reading the business branches', async () => {
        jest.mocked(getServiceClient).mockReturnValue(fakeDb({ businesses: { data: [], error: null } }).client);
        const own = fakeDb({});
        await expect(isBusinessInOpenRankingCity(own.client, 'biz-1')).resolves.toBe(false);
        expect(own.from).not.toHaveBeenCalled();
    });

    it('true when the business has an active branch in an open city', async () => {
        jest.mocked(getServiceClient).mockReturnValue(fakeDb({
            businesses: { data: ids(10).map((id) => ({ id })), error: null },
            branches: { data: ids(10).map((biz_id) => ({ biz_id, city: 'osh' })), error: null },
        }).client);
        const own = fakeDb({ branches: { data: [{ id: 'branch-1' }], error: null } });
        await expect(isBusinessInOpenRankingCity(own.client, 'biz-1')).resolves.toBe(true);
        expect(own.calls).toEqual(expect.arrayContaining([
            { table: 'branches', method: 'eq', args: ['biz_id', 'biz-1'] },
            { table: 'branches', method: 'eq', args: ['is_active', true] },
            { table: 'branches', method: 'in', args: ['city', ['osh']] },
        ]));
    });
});
