/**
 * «Для кого» in the catalog APIs (docs/AUDIENCE_SPLIT.md): `audience=women|men` narrows the bookable list
 * with public_bookable_business_ids_for; no value keeps the old list; anything else is 400 invalid_audience.
 */
import { parseAudienceParam } from '@/lib/audienceParam';
import { listBranchesMap } from '@/lib/branchesMapService';
import { runBranchesMapHttp } from '@/lib/branchesMapHttpService';
import { buildNearbyBranches } from '@/lib/branchesNearbyService';
import { runMobileBusinessesHttp } from '@/lib/mobileBusinessesHttpService';
import { listMobileBusinesses } from '@/lib/mobileBusinessesService';
import { loadBookableBusinessIds } from '@/lib/publicCatalog';

import { branch, fakeBranchClient } from './branches/fakeBranchQuery';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn(() => ({})) }));
jest.mock('@/lib/mobileBusinessesService', () => ({
    ...jest.requireActual('@/lib/mobileBusinessesService'),
    listMobileBusinesses: jest.fn(),
}));
jest.mock('@/lib/branchesMapService', () => ({
    ...jest.requireActual('@/lib/branchesMapService'),
    listBranchesMap: jest.fn(),
}));

const realListMobileBusinesses = jest.requireActual('@/lib/mobileBusinessesService').listMobileBusinesses as typeof listMobileBusinesses;
const realListBranchesMap = jest.requireActual('@/lib/branchesMapService').listBranchesMap as typeof listBranchesMap;

describe('audience query parameter', () => {
    it.each([
        [null, { ok: true, audience: null }],
        ['', { ok: true, audience: null }],
        [' men ', { ok: true, audience: 'men' }],
        ['women', { ok: true, audience: 'women' }],
        ['all', { ok: false }],
        ['Men', { ok: false }],
    ])('%p → %j', (value, expected) => {
        expect(parseAudienceParam(value)).toEqual(expected);
    });
});

describe('loadBookableBusinessIds', () => {
    it('asks the side-aware rule only when a side is chosen', async () => {
        const rpc = jest.fn().mockResolvedValue({ data: ['biz-men'], error: null });

        expect(await loadBookableBusinessIds({ rpc } as never, 'men')).toEqual({ ok: true, ids: ['biz-men'] });
        expect(rpc).toHaveBeenCalledWith('public_bookable_business_ids_for', { p_audience: 'men' });

        await loadBookableBusinessIds({ rpc } as never, null);
        expect(rpc).toHaveBeenLastCalledWith('public_bookable_business_ids');
    });
});

describe('GET /api/mobile/businesses', () => {
    beforeEach(() => jest.mocked(listMobileBusinesses).mockReset().mockResolvedValue({ ok: true, data: [] }));

    it('passes the side to the service', async () => {
        await runMobileBusinessesHttp(new Request('http://localhost/api/mobile/businesses?audience=women'));
        expect(listMobileBusinesses).toHaveBeenCalledWith(expect.objectContaining({ audience: 'women' }));
    });

    it('refuses an unknown side before reading anything', async () => {
        const response = await runMobileBusinessesHttp(new Request('http://localhost/api/mobile/businesses?audience=all'));
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('invalid_audience');
        expect(listMobileBusinesses).not.toHaveBeenCalled();
    });

    it('lists the side-aware ids and returns each salon\'s audience', async () => {
        const range = jest.fn().mockResolvedValue({ data: [{ id: 'b', name: 'Barber', slug: 'barber', audience: 'men' }], error: null });
        const order = jest.fn().mockReturnValue({ range });
        const inIds = jest.fn().mockReturnValue({ order });
        const select = jest.fn().mockReturnValue({ eq: () => ({ in: inIds }) });
        const rpc = jest.fn().mockResolvedValue({ data: ['b'], error: null });

        const result = await realListMobileBusinesses({ supabase: { rpc, from: () => ({ select }) } as never, audience: 'men' });

        expect(rpc).toHaveBeenCalledWith('public_bookable_business_ids_for', { p_audience: 'men' });
        expect(select.mock.calls[0][0]).toContain('audience');
        expect(inIds).toHaveBeenCalledWith('id', ['b']);
        expect(result.ok && result.data[0].audience).toBe('men');
    });
});

describe('GET /api/branches/map and /nearby', () => {
    beforeEach(() => jest.mocked(listBranchesMap).mockReset().mockResolvedValue({ ok: true, data: [] }));

    it('map: passes the side and refuses an unknown one', async () => {
        await runBranchesMapHttp(new Request('http://localhost/api/branches/map?audience=men&categoryId=spa'));
        expect(listBranchesMap).toHaveBeenCalledWith(expect.objectContaining({ audience: 'men', categoryId: 'spa' }));

        const bad = await runBranchesMapHttp(new Request('http://localhost/api/branches/map?audience=kids'));
        expect(bad.status).toBe(400);
        expect((await bad.json()).error).toBe('invalid_audience');
    });

    it('map service narrows branches to the side-aware businesses', async () => {
        const fake = fakeBranchClient([{ data: [branch('a', 40.5, 72.8)], error: null }]);

        await realListBranchesMap({ supabase: fake.client as never, audience: 'women' });

        expect(fake.rpcs).toEqual(['public_bookable_business_ids_for']);
        expect(fake.rpcArgs).toEqual([{ p_audience: 'women' }]);
    });

    it('nearby: the side reaches the bookable rule; an unknown one is 400', async () => {
        const fake = fakeBranchClient([{ data: [], error: null }]);

        await buildNearbyBranches({ supabase: fake.client as never, requestUrl: 'http://localhost/api/branches/nearby?lat=40.5&lon=72.8&audience=men' });
        expect(fake.rpcArgs).toEqual([{ p_audience: 'men' }]);

        const bad = await buildNearbyBranches({ supabase: fake.client as never, requestUrl: 'http://localhost/api/branches/nearby?lat=40.5&lon=72.8&audience=x' });
        expect(bad).toMatchObject({ ok: false, error: 'invalid_audience', status: 400 });
    });

    it('nearby without a side keeps the plain bookable rule', async () => {
        const fake = fakeBranchClient([{ data: [], error: null }]);

        await buildNearbyBranches({ supabase: fake.client as never, requestUrl: 'http://localhost/api/branches/nearby?lat=40.5&lon=72.8' });
        expect(fake.rpcs).toEqual(['public_bookable_business_ids']);
    });
});
