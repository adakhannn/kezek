/**
 * Specialty tiles (client direction C, package S5): `specialty=<slug>` on GET /api/mobile/businesses (and
 * the website home, which uses the same helper) keeps only bookable businesses with an active service of
 * that specialty for the chosen side. The catalogue still carries review_avg / review_count for the rows.
 */
import { runMobileBusinessesHttp } from '@/lib/mobileBusinessesHttpService';
import { listMobileBusinesses } from '@/lib/mobileBusinessesService';
import { specialtyBusinessIds } from '@/lib/publicSpecialties';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn(() => ({})) }));
jest.mock('@/lib/mobileBusinessesService', () => ({
    ...jest.requireActual('@/lib/mobileBusinessesService'),
    listMobileBusinesses: jest.fn(),
}));

const realListMobileBusinesses = jest.requireActual('@/lib/mobileBusinessesService').listMobileBusinesses as typeof listMobileBusinesses;

type Result = { data: unknown; error: unknown };

/** services → `servicesResult`; businesses → `businessesResult`; records the filters. */
function fakeCatalog(servicesResult: Result, businessesResult: Result = { data: [], error: null }) {
    const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
    const from = jest.fn((table: string) => {
        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'in', 'or', 'contains', 'order', 'range']) {
            chain[method] = (...args: unknown[]) => {
                calls.push({ table, method, args });
                return chain;
            };
        }
        const result = table === 'services' ? servicesResult : businessesResult;
        chain.then = (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve);
        return chain;
    });
    const rpc = jest.fn().mockResolvedValue({ data: ['a', 'b', 'c'], error: null });
    return { client: { from, rpc }, calls };
}

describe('specialtyBusinessIds', () => {
    it('keeps businesses with a service of the specialty for the side, in catalogue order', async () => {
        const fake = fakeCatalog({
            data: [
                { biz_id: 'c', audience: 'all', specialty: { slug: 'nails', sort: 30 }, business: { audience: 'all' } },
                { biz_id: 'a', audience: 'men', specialty: { slug: 'nails', sort: 30 }, business: { audience: 'all' } },
                { biz_id: 'b', audience: 'all', specialty: { slug: 'nails', sort: 30 }, business: { audience: 'men' } },
            ],
            error: null,
        });
        expect(await specialtyBusinessIds(fake.client as never, ['a', 'b', 'c'], 'nails', 'women')).toEqual({ ok: true, ids: ['c'] });
        expect(await specialtyBusinessIds(fake.client as never, ['a', 'b', 'c'], 'nails', null)).toEqual({ ok: true, ids: ['a', 'b', 'c'] });
        expect(fake.calls).toEqual(expect.arrayContaining([
            { table: 'services', method: 'eq', args: ['active', true] },
            { table: 'services', method: 'eq', args: ['specialty.slug', 'nails'] },
            { table: 'services', method: 'eq', args: ['branch.is_active', true] },
            { table: 'services', method: 'in', args: ['biz_id', ['a', 'b', 'c']] },
        ]));
    });

    it('reads nothing for an empty list and reports a failed read', async () => {
        const fake = fakeCatalog({ data: null, error: { message: 'boom' } });
        expect(await specialtyBusinessIds(fake.client as never, [], 'hair', null)).toEqual({ ok: true, ids: [] });
        expect(fake.client.from).not.toHaveBeenCalled();
        expect((await specialtyBusinessIds(fake.client as never, ['a'], 'hair', null)).ok).toBe(false);
    });
});

describe('GET /api/mobile/businesses?specialty=', () => {
    beforeEach(() => jest.mocked(listMobileBusinesses).mockReset().mockResolvedValue({ ok: true, data: [] }));

    it('passes a known specialty and refuses an unknown one', async () => {
        await runMobileBusinessesHttp(new Request('http://localhost/api/mobile/businesses?specialty=hair&audience=women'));
        expect(listMobileBusinesses).toHaveBeenCalledWith(expect.objectContaining({ specialty: 'hair', audience: 'women' }));

        const bad = await runMobileBusinessesHttp(new Request('http://localhost/api/mobile/businesses?specialty=dentist'));
        expect(bad.status).toBe(400);
        expect((await bad.json()).error).toBe('invalid_specialty');
    });

    it('narrows the catalogue to the specialty and still returns the review fields', async () => {
        const fake = fakeCatalog(
            { data: [{ biz_id: 'b', audience: 'all', specialty: { slug: 'hair', sort: 10 }, business: { audience: 'all' } }], error: null },
            { data: [{ id: 'b', name: 'B', slug: 'b', review_avg: '4.80', review_count: 37 }], error: null },
        );
        const result = await realListMobileBusinesses({ supabase: fake.client as never, specialty: 'hair' });
        expect(fake.calls).toContainEqual({ table: 'businesses', method: 'in', args: ['id', ['b']] });
        const select = fake.calls.find((call) => call.table === 'businesses' && call.method === 'select');
        expect(String(select?.args[0])).toContain('review_avg');
        expect(String(select?.args[0])).toContain('review_count');
        expect(result.ok && result.data[0]).toMatchObject({ id: 'b', review_avg: 4.8, review_count: 37 });
    });

    it('answers 500 without the raw error when the specialty read fails', async () => {
        const fake = fakeCatalog({ data: null, error: { message: 'relation "x" does not exist' } });
        const result = await realListMobileBusinesses({ supabase: fake.client as never, specialty: 'hair' });
        expect(result.ok).toBe(false);
        expect(JSON.stringify(result)).not.toContain('relation');
    });
});
