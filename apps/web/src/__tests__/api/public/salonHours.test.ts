/** The hours by weekday and the closed dates of a salon's branches, for the app (docs/api/BOOKING_AND_CATALOG.md). */
import { GET } from '@/app/api/public/salons/[slug]/hours/route';

jest.mock('next/cache', () => ({ unstable_cache: (load: unknown) => load }));
jest.mock('@/lib/publicBusinessPageData', () => ({ loadPublicBusinessPage: jest.fn() }));
jest.mock('@/lib/scheduling/branchClosuresPublic', () => ({ ...jest.requireActual('@/lib/scheduling/branchClosuresPublic'), askClosuresAhead: jest.fn(async () => ({})) }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    RateLimitConfigs: { publicRead: {} },
}));

const { loadPublicBusinessPage } = jest.requireMock('@/lib/publicBusinessPageData');
const { askClosuresAhead } = jest.requireMock('@/lib/scheduling/branchClosuresPublic');
const { getServiceClient } = jest.requireMock('@/lib/supabaseService');

function database(rows: unknown[] | null) {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq']) chain[method] = () => chain;
    chain.in = async () => ({ data: rows, error: rows ? null : { message: 'x' } });
    getServiceClient.mockReturnValue({ from: () => chain });
}
const get = (slug: string) => GET(new Request(`http://localhost/api/public/salons/${slug}/hours`), { params: Promise.resolve({ slug }) });

beforeEach(() => {
    jest.clearAllMocks();
    // 20:00 UTC on the 24th is already the 25th in Bishkek.
    jest.useFakeTimers({ now: new Date('2026-12-24T20:00:00Z'), doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
    loadPublicBusinessPage.mockResolvedValue({ biz: { id: 'biz-1', tz: 'Asia/Bishkek' }, branches: [{ id: 'b1' }, { id: 'b2' }] });
    askClosuresAhead.mockResolvedValue({ b2: [{ from: '2026-12-31', to: '2027-01-02', note: 'С праздником' }] });
    database([
        { branch_id: 'b1', day_of_week: 1, intervals: [{ start: '09:00', end: '20:00' }], breaks: [{ start: '13:00', end: '14:00' }] },
        { branch_id: 'b1', day_of_week: 2, intervals: [{ start: '09:00', end: '20:00' }], breaks: [] },
        { branch_id: 'b1', day_of_week: 0, intervals: [] },
    ]);
});
afterEach(() => jest.useRealTimers());

test('answers the week and the closed dates of every active branch, kept by the CDN', async () => {
    const response = await get('salon');
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=300');
    expect(await response.json()).toEqual({
        ok: true,
        data: {
            tz: 'Asia/Bishkek',
            branches: [
                // The break of Monday is not opening hours.
                { branchId: 'b1', week: { 0: [], 1: [{ start: '09:00', end: '13:00' }, { start: '14:00', end: '20:00' }], 2: [{ start: '09:00', end: '20:00' }] }, closures: [] },
                { branchId: 'b2', week: {}, closures: [{ from: '2026-12-31', to: '2027-01-02', note: 'С праздником' }] },
            ],
        },
    });
    expect(askClosuresAhead).toHaveBeenCalledWith(expect.anything(), ['b1', 'b2'], '2026-12-25');
});

test('closed dates that could not be read do not take the hours away', async () => {
    askClosuresAhead.mockRejectedValue(new Error('the database is down'));
    const { data } = await (await get('salon')).json();
    expect(data.branches.map((branch: { closures: unknown[] }) => branch.closures)).toEqual([[], []]);
    expect(data.branches[0].week[2]).toEqual([{ start: '09:00', end: '20:00' }]);
});

test('hours that could not be read are not kept', async () => {
    database(null);
    const response = await get('salon');
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
});

test('an unknown salon and a broken slug are 404, the second without a read', async () => {
    loadPublicBusinessPage.mockResolvedValue(null);
    expect((await get('nobody')).status).toBe(404);
    loadPublicBusinessPage.mockClear();
    expect((await get('no such')).status).toBe(404);
    expect(loadPublicBusinessPage).not.toHaveBeenCalled();
});
