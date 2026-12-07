import { listMobileBusinesses } from '@/lib/mobileBusinessesService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

/** A PostgREST builder stand-in: select → eq(is_approved) → in(id) → [or] → [contains] → order → range. */
function fakeClient(page: { data: unknown[] | null; error: unknown }, bookable: { data: string[] | null; error: unknown } = { data: ['1'], error: null }) {
    const range = jest.fn().mockResolvedValue(page);
    const order = jest.fn().mockReturnValue({ range });
    const contains = jest.fn().mockReturnValue({ order });
    const or = jest.fn().mockReturnValue({ contains, order });
    const inIds = jest.fn().mockReturnValue({ or, contains, order });
    const eq = jest.fn().mockReturnValue({ in: inIds });
    const select = jest.fn().mockReturnValue({ eq });
    const from = jest.fn().mockReturnValue({ select });
    const rpc = jest.fn().mockResolvedValue(bookable);
    return { client: { from, rpc } as never, from, rpc, eq, inIds, or, contains, range };
}

describe('mobileBusinessesService', () => {
    test('applies escaped search and category filters before loading data', async () => {
        const fake = fakeClient({ data: [], error: null });

        const result = await listMobileBusinesses({
            supabase: fake.client,
            search: 'spa_%test',
            category: 'massage',
        });

        expect(fake.or).toHaveBeenCalledWith('name.ilike.%spa\\_\\%test%,address.ilike.%spa\\_\\%test%');
        expect(fake.contains).toHaveBeenCalledWith('categories', ['massage']);
        expect(fake.range).toHaveBeenCalledWith(0, 19);
        expect(result).toEqual({ ok: true, data: [] });
    });

    test('lists only businesses a client can book (the website catalog rule)', async () => {
        const fake = fakeClient({ data: [], error: null }, { data: ['biz-a', 'biz-b'], error: null });

        await listMobileBusinesses({ supabase: fake.client });

        expect(fake.rpc).toHaveBeenCalledWith('public_bookable_business_ids');
        expect(fake.eq).toHaveBeenCalledWith('is_approved', true);
        expect(fake.inIds).toHaveBeenCalledWith('id', ['biz-a', 'biz-b']);
    });

    test('fails instead of listing empty businesses when the rule cannot be read', async () => {
        const fake = fakeClient({ data: [], error: null }, { data: null, error: { message: 'rpc failed' } });

        const result = await listMobileBusinesses({ supabase: fake.client });

        expect(result).toMatchObject({ ok: false, error: 'internal', status: 500 });
        expect(fake.from).not.toHaveBeenCalled();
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

        expect(fake.range).toHaveBeenCalledWith(100, 149);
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
