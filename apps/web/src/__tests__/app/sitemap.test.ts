import * as nextCache from 'next/cache';

import type { cacheLikeNext } from '@/__tests__/helpers/nextCache';
import sitemap, { dynamic } from '@/app/sitemap';

jest.mock('next/cache', () => jest.requireActual('@/__tests__/helpers/nextCache').cacheLikeNext());

const { state } = nextCache as unknown as ReturnType<typeof cacheLikeNext>;
const env = process.env;
const fetchMock = jest.fn();
const answer = (slugs: Array<string | null>, total: number) => ({ ok: true, json: async () => ({ total, rows: slugs.map((slug) => ({ slug })) }) });
const salons = async () => (await sitemap()).map(({ url }) => url).filter((url) => url.includes('/b/'));

beforeEach(() => {
    process.env = { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', NEXT_PUBLIC_SITE_ORIGIN: 'https://kezek.test' };
    fetchMock.mockReset();
    state.clear();
    global.fetch = fetchMock as never;
});
afterEach(() => { jest.useRealTimers(); });
afterAll(() => { process.env = env; });

test('lists the salons of the catalogue: approved and open for booking', async () => {
    fetchMock.mockResolvedValueOnce(answer(['salon-ak', null, 'salon-boz'], 3));
    expect(await salons()).toEqual([expect.stringMatching(/\/b\/salon-ak$/), expect.stringMatching(/\/b\/salon-boz$/)]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/rest/v1/rpc/public_catalog_businesses?p_order=name&p_limit=50&p_offset=0');
});

test('reads the catalogue page by page', async () => {
    const page = (from: number, count: number) => answer(Array.from({ length: count }, (_, index) => `s-${from + index}`), 70);
    fetchMock.mockResolvedValueOnce(page(0, 50)).mockResolvedValueOnce(page(50, 20));
    expect(await salons()).toHaveLength(70);
    expect(fetchMock.mock.calls[1][0]).toContain('p_offset=50');
    expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('is made for the one who asks, and the catalogue is read once an hour: a salon that left is not named the next day', async () => {
    expect(dynamic).toBe('force-dynamic');
    jest.useFakeTimers({ now: new Date('2027-01-01T04:20:00Z') });
    fetchMock.mockResolvedValueOnce(answer(['salon-ak', 'salon-boz'], 2)).mockResolvedValueOnce(answer(['salon-ak'], 1));
    expect(await salons()).toHaveLength(2);
    jest.setSystemTime(new Date('2027-01-01T05:10:00Z'));
    expect(await salons()).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date('2027-01-02T04:20:00Z'));
    expect(await salons()).toEqual([expect.stringMatching(/\/b\/salon-ak$/)]);
});

test('without the database the public pages are still listed', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
    const entries = await sitemap();
    expect(entries.some(({ url }) => url.endsWith('/pricing'))).toBe(true);
    expect(entries.some(({ url }) => url.endsWith('/business'))).toBe(true);
    expect(entries.filter(({ url }) => url.includes('/help'))).toHaveLength(6);
    expect(entries.every(({ url }) => !url.includes('/b/'))).toBe(true);
});
