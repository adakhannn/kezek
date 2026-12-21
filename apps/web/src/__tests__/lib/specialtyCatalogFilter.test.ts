/**
 * Specialty tiles (client direction C, package S5): `specialty=<slug>` on GET /api/mobile/businesses (and
 * the website home, through the same SQL function) keeps only bookable businesses with an active service of
 * that specialty for the chosen side. The catalogue still carries review_avg / review_count for the rows.
 */
import { runMobileBusinessesHttp } from '@/lib/mobileBusinessesHttpService';
import { listMobileBusinesses } from '@/lib/mobileBusinessesService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn(() => ({})) }));
jest.mock('@/lib/mobileBusinessesService', () => ({
    ...jest.requireActual('@/lib/mobileBusinessesService'),
    listMobileBusinesses: jest.fn(),
}));

const realListMobileBusinesses = jest.requireActual('@/lib/mobileBusinessesService').listMobileBusinesses as typeof listMobileBusinesses;

/** public_catalog_businesses stand-in (audit A8: the specialty filter is in SQL, scripts/test-public-catalog-rpc-isolated.cjs). */
function fakeCatalog(answer: { data: unknown; error: unknown }) {
    const rpc = jest.fn().mockResolvedValue(answer);
    return { client: { rpc }, rpc };
}

describe('GET /api/mobile/businesses?specialty=', () => {
    beforeEach(() => jest.mocked(listMobileBusinesses).mockReset().mockResolvedValue({ ok: true, data: [] }));

    it('passes a known specialty and refuses an unknown one', async () => {
        await runMobileBusinessesHttp(new Request('http://localhost/api/mobile/businesses?specialty=hair&audience=women'));
        expect(listMobileBusinesses).toHaveBeenCalledWith(expect.objectContaining({ specialty: 'hair', audience: 'women' }));

        const bad = await runMobileBusinessesHttp(new Request('http://localhost/api/mobile/businesses?specialty=dentist'));
        expect(bad.status).toBe(400);
        expect((await bad.json()).error).toBe('invalid_specialty');
    });

    it('asks the SQL catalog for the specialty and still returns the review fields', async () => {
        const fake = fakeCatalog({ data: { total: 1, rows: [{ id: 'b', name: 'B', slug: 'b', review_avg: '4.80', review_count: 37 }] }, error: null });
        const result = await realListMobileBusinesses({ supabase: fake.client as never, specialty: 'hair' });
        expect(fake.rpc).toHaveBeenCalledWith('public_catalog_businesses', expect.objectContaining({ p_specialty: 'hair' }));
        expect(result.ok && result.data[0]).toMatchObject({ id: 'b', review_avg: 4.8, review_count: 37 });
    });

    it('answers 500 without the raw error when the catalog read fails', async () => {
        const fake = fakeCatalog({ data: null, error: { message: 'relation "x" does not exist' } });
        const result = await realListMobileBusinesses({ supabase: fake.client as never, specialty: 'hair' });
        expect(result.ok).toBe(false);
        expect(JSON.stringify(result)).not.toContain('relation');
    });
});
