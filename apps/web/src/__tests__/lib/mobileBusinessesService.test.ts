import { listMobileBusinesses } from '@/lib/mobileBusinessesService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

/** The catalog is one SQL call since audit A8 (public_catalog_businesses): rows and the total come back together. */
function fakeClient(page: { data: unknown[] | null; error: unknown }) {
    const rpc = jest.fn().mockResolvedValue(page.error ? { data: null, error: page.error } : { data: { total: page.data?.length ?? 0, rows: page.data }, error: null });
    const from = jest.fn();
    return { client: { from, rpc } as never, from, rpc };
}

describe('mobileBusinessesService', () => {
    test('passes search, category and the first page to the SQL catalog, sorted by name', async () => {
        const fake = fakeClient({ data: [], error: null });

        const result = await listMobileBusinesses({
            supabase: fake.client,
            search: '  spa_%test ',
            category: 'massage',
        });

        // Escaping of % and _ is in SQL now; the service passes the trimmed text.
        expect(fake.rpc).toHaveBeenCalledWith('public_catalog_businesses', {
            p_q: 'spa_%test', p_cat: 'massage', p_order: 'name', p_limit: 20, p_offset: 0,
        });
        expect(fake.from).not.toHaveBeenCalled();
        expect(result).toEqual({ ok: true, data: [] });
    });

    test('the side and the specialty go to SQL too; no id list is sent', async () => {
        const fake = fakeClient({ data: [], error: null });

        await listMobileBusinesses({ supabase: fake.client, audience: 'women', specialty: 'nails' });

        expect(fake.rpc).toHaveBeenCalledTimes(1);
        expect(fake.rpc).toHaveBeenCalledWith('public_catalog_businesses', {
            p_audience: 'women', p_specialty: 'nails', p_order: 'name', p_limit: 20, p_offset: 0,
        });
    });

    test('maps database rows to public dto payload', async () => {
        const fake = fakeClient({
            data: [
                {
                    id: 1,
                    name: 'Salon',
                    slug: 'salon',
                    address: 'Main st',
                    phones: ['+996555123456'],
                    categories: ['massage'],
                    review_avg: '4.80',
                    review_count: 37,
                    logo_url: 'https://storage.test/object/public/avatars/business-logos/1/logo.png',
                    cover_url: 'https://storage.test/object/public/business-covers/1/cover.jpg',
                },
                // A salon without a cover (or an older row without the column): null, never undefined.
                { id: 2, name: 'Bare', slug: 'bare', address: null, phones: null, categories: null, review_avg: null, review_count: 0 },
            ],
            error: null,
        });

        const result = await listMobileBusinesses({ supabase: fake.client });

        expect(result).toEqual({
            ok: true,
            data: [
                {
                    id: '1',
                    name: 'Salon',
                    slug: 'salon',
                    address: 'Main st',
                    phones: ['+996555123456'],
                    categories: ['massage'],
                    // The internal index is not public since Ratings v2; released apps read null.
                    rating_score: null,
                    review_avg: 4.8,
                    review_count: 37,
                    logo_url: 'https://storage.test/object/public/avatars/business-logos/1/logo.png',
                    cover_url: 'https://storage.test/object/public/business-covers/1/cover.jpg',
                    audience: 'all',
                },
                {
                    id: '2', name: 'Bare', slug: 'bare', address: null, phones: null, categories: null,
                    rating_score: null, review_avg: null, review_count: 0, logo_url: null, cover_url: null, audience: 'all',
                },
            ],
        });
    });

    test('loads the requested page and clamps page size', async () => {
        const fake = fakeClient({ data: [], error: null });

        await listMobileBusinesses({ supabase: fake.client, page: 3, limit: 100 });

        expect(fake.rpc).toHaveBeenCalledWith('public_catalog_businesses', { p_order: 'name', p_limit: 50, p_offset: 100 });
    });

    test('returns internal error payload when query fails', async () => {
        const fake = fakeClient({ data: null, error: { message: 'db failed' } });

        const result = await listMobileBusinesses({ supabase: fake.client });

        expect(result).toEqual({
            ok: false,
            error: 'internal',
            message: 'Не удалось загрузить список бизнесов',
            status: 500,
        });
    });
});
