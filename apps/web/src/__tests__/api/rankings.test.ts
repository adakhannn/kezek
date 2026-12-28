/**
 * Master rankings HTTP (docs/RATINGS_V2.md §3): the public top and periods, the master's consent, the
 * owner's block, the monthly cron and the super-admin compute. The ranking tables are closed to client
 * sessions, so every route reads them with the service role after its own access check.
 */
import { GET as ownerGET } from '@/app/api/dashboard/rankings/route';
import { GET as cronGET } from '@/app/api/cron/staff-rankings/route';
import { GET as periodsGET } from '@/app/api/rankings/periods/route';
import { GET as topGET } from '@/app/api/rankings/route';
import { GET as consentGET, POST as consentPOST } from '@/app/api/staff/ranking-consent/route';
import { POST as computePOST } from '@/app/admin/api/rankings/compute/route';
import { POST as configPOST } from '@/app/admin/api/rankings/config/route';
import { createMockRequest, expectErrorResponse, expectSuccessResponse } from './testHelpers';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { isBusinessInOpenRankingCity, readOpenRankingCities } from '@/lib/rankings/rankingsOpen';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getStaffContextForRequest: jest.fn(), getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/adminHttpAccess', () => ({ requireCurrentSuperAdmin: jest.fn() }));
jest.mock('@/lib/rankings/rankingsOpen', () => ({
    isBusinessInOpenRankingCity: jest.fn(async () => false),
    readOpenRankingCities: jest.fn(async () => []),
}));
jest.mock('@/lib/cronExecutionTracking', () => ({ trackCronExecution: jest.fn((_job: string, action: () => unknown) => action()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn(), logInfo: jest.fn() }));

type Result = { data: unknown; error: unknown };
type Call = { table: string; method: string; args: unknown[] };

/** A service client stand-in: each table answers `results[table]` (or a function of the recorded calls). */
function fakeAdmin(results: Record<string, Result | ((calls: Call[]) => Result)>, rpcResult: Result = { data: null, error: null }) {
    const calls: Call[] = [];
    const from = jest.fn((table: string) => {
        const own: Call[] = [];
        const answer = () => {
            const value = results[table] ?? { data: null, error: null };
            return Promise.resolve(typeof value === 'function' ? value(own) : value);
        };
        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'lte', 'gte', 'in', 'is', 'order', 'limit', 'update']) {
            chain[method] = (...args: unknown[]) => {
                const call = { table, method, args };
                calls.push(call);
                own.push(call);
                return chain;
            };
        }
        chain.maybeSingle = answer;
        chain.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => answer().then(resolve, reject);
        return chain;
    });
    const rpc = jest.fn(() => Promise.resolve(rpcResult));
    return { client: { from, rpc }, calls, from, rpc };
}

const snapshotRow = (place: number, overrides: Record<string, unknown> = {}) => ({
    place,
    score: '4.812',
    reviews_count: 12,
    returning_share: '0.7200',
    clients_count: 25,
    staff_id: `staff-${place}`,
    staff: { full_name: `Master ${place}`, avatar_url: null, branch_id: 'branch-1', is_active: true, ranking_opt_in: true },
    businesses: { id: 'biz-1', name: 'Barbershop', slug: 'barbershop', is_approved: true, in_catalog: true, ranking_opt_out: false },
    ...overrides,
});

const topRequest = (query: string) => createMockRequest(`http://localhost/api/rankings?${query}`);

beforeEach(() => {
    jest.clearAllMocks();
});

describe('GET /api/rankings', () => {
    test.each([
        ['period=week&specialty=barber', 'invalid_period'],
        ['period=month&start=2026-11-02&specialty=barber', 'invalid_period'],
        ['period=year&start=2026-11-01&specialty=barber', 'invalid_period'],
        ['city=tokyo&specialty=barber', 'invalid_city'],
        ['city=osh', 'invalid_specialty'],
        ['specialty=astronaut', 'invalid_specialty'],
    ])('400 for %s', async (query, code) => {
        const admin = fakeAdmin({});
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        await expectErrorResponse(await topGET(topRequest(query)), 400, code);
        expect(admin.from).not.toHaveBeenCalled();
    });

    test('the published top skips masters who withdrew and businesses that opted out or left the catalogue; places stay frozen', async () => {
        const admin = fakeAdmin({
            staff_ranking_periods: { data: { period_start: '2026-11-01' }, error: null },
            specialties: { data: { id: 'sp-barber' }, error: null },
            staff_ranking_groups: { data: { participants: 7, published: true }, error: null },
            staff_rankings: {
                data: [
                    snapshotRow(1),
                    snapshotRow(2, { staff: { full_name: 'Gone', avatar_url: null, branch_id: null, is_active: true, ranking_opt_in: false } }),
                    snapshotRow(3, { businesses: { id: 'biz-2', name: 'Hidden', slug: 'hidden', is_approved: true, in_catalog: true, ranking_opt_out: true } }),
                    snapshotRow(4),
                    snapshotRow(5, { businesses: { id: 'biz-3', name: 'Link only', slug: 'link-only', is_approved: true, in_catalog: false, ranking_opt_out: false } }),
                ],
                error: null,
            },
        });
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);

        const response = await topGET(topRequest('period=month&start=2026-11-01&city=osh&specialty=barber'));
        const data = await expectSuccessResponse(response);

        expect(data).toMatchObject({ period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'barber', status: 'published', participants: 7 });
        expect(data.items).toEqual([
            { place: 1, staff_id: 'staff-1', full_name: 'Master 1', avatar_url: null, branch_id: 'branch-1', business: { id: 'biz-1', name: 'Barbershop', slug: 'barbershop' }, score: 4.812, reviews_count: 12, returning_share: 0.72, clients_count: 25 },
            expect.objectContaining({ place: 4, staff_id: 'staff-4' }),
        ]);
        // Lower places are never read; the public answer may be cached.
        expect(admin.calls).toContainEqual({ table: 'staff_rankings', method: 'lte', args: ['place', 10] });
        expect(response.headers.get('Cache-Control')).toContain('s-maxage');
    });

    test('a group below the threshold is «few participants»; a period without a snapshot is «not ready»', async () => {
        const few = fakeAdmin({
            staff_ranking_periods: { data: { period_start: '2026-11-01' }, error: null },
            specialties: { data: { id: 'sp-nails' }, error: null },
            staff_ranking_groups: { data: { participants: 3, published: false }, error: null },
        });
        jest.mocked(getServiceClient).mockReturnValue(few.client as never);
        expect(await expectSuccessResponse(await topGET(topRequest('start=2026-11-01&specialty=nails'))))
            .toMatchObject({ status: 'few_participants', participants: 3, items: [] });
        expect(few.from).not.toHaveBeenCalledWith('staff_rankings');

        const none = fakeAdmin({ staff_ranking_periods: { data: null, error: null } });
        jest.mocked(getServiceClient).mockReturnValue(none.client as never);
        expect(await expectSuccessResponse(await topGET(topRequest('specialty=hair'))))
            .toMatchObject({ status: 'not_ready', period_start: null, items: [] });
    });

    test('a database failure is a 500 without its text', async () => {
        const admin = fakeAdmin({ staff_ranking_periods: { data: null, error: { message: 'relation secret does not exist' } } });
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        const response = await topGET(topRequest('specialty=hair'));
        await expectErrorResponse(response, 500, 'internal');
    });
});

describe('GET /api/rankings/periods', () => {
    test('periods newest first with their groups ordered by city and specialty', async () => {
        const admin = fakeAdmin({
            staff_ranking_periods: { data: [
                { period_kind: 'month', period_start: '2026-11-01', computed_at: '2026-11-30T21:00:00Z' },
                { period_kind: 'year', period_start: '2025-01-01', computed_at: '2025-12-31T21:00:00Z' },
            ], error: null },
            staff_ranking_groups: { data: [
                { period_kind: 'month', period_start: '2026-11-01', city: 'osh', participants: 6, reviews_count: 40, published: true, specialties: { slug: 'nails' } },
                { period_kind: 'month', period_start: '2026-11-01', city: 'osh', participants: 2, reviews_count: 12, published: false, specialties: { slug: 'barber' } },
                { period_kind: 'month', period_start: '2026-11-01', city: 'mars', participants: 9, reviews_count: 99, published: true, specialties: { slug: 'barber' } },
            ], error: null },
        });
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        const data = await expectSuccessResponse(await periodsGET(createMockRequest('http://localhost/api/rankings/periods')));
        expect(data.periods).toEqual([
            { period_kind: 'month', period_start: '2026-11-01', computed_at: '2026-11-30T21:00:00Z', groups: [
                { city: 'osh', specialty: 'barber', participants: 2, reviews_count: 12, published: false },
                { city: 'osh', specialty: 'nails', participants: 6, reviews_count: 40, published: true },
            ] },
            { period_kind: 'year', period_start: '2025-01-01', computed_at: '2025-12-31T21:00:00Z', groups: [] },
        ]);
        expect(data.cities).toEqual(['osh', 'bishkek', 'other']);
        // Audit P2: no city has 10+ businesses with reviews yet, so the app hides its top entries.
        expect(data.rankingsOpen).toBe(false);
        expect(data.openCities).toEqual([]);
    });

    test('rankingsOpen and openCities follow the open ranking cities (audit P2)', async () => {
        const admin = fakeAdmin({ staff_ranking_periods: { data: [], error: null }, staff_ranking_groups: { data: [], error: null } });
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        jest.mocked(readOpenRankingCities).mockResolvedValueOnce(['osh']);
        const data = await expectSuccessResponse(await periodsGET(createMockRequest('http://localhost/api/rankings/periods')));
        expect(data).toMatchObject({ rankingsOpen: true, openCities: ['osh'] });
    });
});

describe('/api/staff/ranking-consent', () => {
    const staffContext = { staffId: 'staff-1', bizId: 'biz-1' };

    test('GET: the consent, the business opt-out and the places of the master\'s own card', async () => {
        jest.mocked(getStaffContextForRequest).mockResolvedValue(staffContext as never);
        jest.mocked(isBusinessInOpenRankingCity).mockResolvedValueOnce(true);
        const admin = fakeAdmin({
            staff: { data: { ranking_opt_in: true }, error: null },
            businesses: { data: { ranking_opt_out: false }, error: null },
            staff_rankings: { data: [{ period_kind: 'month', period_start: '2026-11-01', city: 'osh', place: 2, score: 4.7, reviews_count: 9, returning_share: null, clients_count: 0, staff_id: 'staff-1', specialties: { slug: 'barber' } }], error: null },
        });
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        const data = await expectSuccessResponse(await consentGET(createMockRequest('http://localhost/api/staff/ranking-consent')));
        // Audit P2: the card shows only when the business has a branch in an open ranking city.
        expect(isBusinessInOpenRankingCity).toHaveBeenCalledWith(admin.client, 'biz-1');
        expect(data).toMatchObject({ rankingsOpen: true, optIn: true, businessOptOut: false, places: [{ period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'barber', place: 2, score: 4.7, reviews_count: 9, returning_share: null, clients_count: 0 }] });
        expect(admin.calls).toContainEqual({ table: 'staff', method: 'eq', args: ['id', 'staff-1'] });
        expect(admin.calls).toContainEqual({ table: 'staff_rankings', method: 'eq', args: ['staff_id', 'staff-1'] });
    });

    test.each([[{}], [{ optIn: 'yes' }], [{ optIn: true, staffId: 'other' }], ['not json']])('POST 400 for %j, nothing written', async (body) => {
        const admin = fakeAdmin({});
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        await expectErrorResponse(await consentPOST(createMockRequest('http://localhost/api/staff/ranking-consent', { method: 'POST', body })), 400, 'validation');
        expect(admin.from).not.toHaveBeenCalled();
    });

    test('POST writes only the caller\'s own card', async () => {
        jest.mocked(getStaffContextForRequest).mockResolvedValue(staffContext as never);
        const admin = fakeAdmin({ staff: { data: { ranking_opt_in: false }, error: null } });
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        const data = await expectSuccessResponse(await consentPOST(createMockRequest('http://localhost/api/staff/ranking-consent', { method: 'POST', body: { optIn: false } })));
        expect(data).toMatchObject({ optIn: false });
        expect(admin.calls).toEqual(expect.arrayContaining([
            { table: 'staff', method: 'update', args: [{ ranking_opt_in: false }] },
            { table: 'staff', method: 'eq', args: ['id', 'staff-1'] },
            { table: 'staff', method: 'eq', args: ['biz_id', 'biz-1'] },
        ]));
    });
});

describe('GET /api/dashboard/rankings', () => {
    test('the business\'s masters in the rankings and the consent count', async () => {
        jest.mocked(getBizContextForManagers).mockResolvedValue({ bizId: 'biz-1' } as never);
        const admin = fakeAdmin({
            businesses: { data: { ranking_opt_out: false }, error: null },
            staff: { data: [{ id: 'a', ranking_opt_in: true }, { id: 'b', ranking_opt_in: false }, { id: 'c', ranking_opt_in: true }], error: null },
            staff_rankings: { data: [{ period_kind: 'year', period_start: '2026-01-01', city: 'bishkek', place: 1, score: 4.9, reviews_count: 40, returning_share: '0.5000', clients_count: 30, staff_id: 'a', specialties: { slug: 'nails' }, staff: { full_name: 'Aida' } }], error: null },
        });
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        const data = await expectSuccessResponse(await ownerGET());
        expect(data).toMatchObject({
            rankingsOpen: false,
            optedOut: false, consenting: 2, total: 3,
            places: [{ staff_id: 'a', full_name: 'Aida', period_kind: 'year', period_start: '2026-01-01', city: 'bishkek', specialty: 'nails', place: 1, score: 4.9, reviews_count: 40, returning_share: 0.5, clients_count: 30 }],
        });
        expect(admin.calls).toContainEqual({ table: 'staff_rankings', method: 'eq', args: ['biz_id', 'biz-1'] });
    });
});

describe('GET /api/cron/staff-rankings', () => {
    const originalSecret = process.env.CRON_SECRET;
    afterEach(() => { process.env.CRON_SECRET = originalSecret; });

    test('401 without the cron secret', async () => {
        process.env.CRON_SECRET = 'cron-secret-value-0123456789';
        jest.mocked(getServiceClient).mockReturnValue(fakeAdmin({}).client as never);
        await expectErrorResponse(await cronGET(createMockRequest('http://localhost/api/cron/staff-rankings')), 401, 'auth');
    });

    test('computes the last finished month and year (frozen afterwards) and reports the notifications', async () => {
        process.env.CRON_SECRET = 'cron-secret-value-0123456789';
        const admin = fakeAdmin({ staff_rankings: { data: [], error: null } }, { data: { status: 'frozen', period_kind: 'month', period_start: '2026-11-01', groups: 2, published: 1, rows: 7 }, error: null });
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        const data = await expectSuccessResponse(await cronGET(createMockRequest('http://localhost/api/cron/staff-rankings', {
            headers: { Authorization: 'Bearer cron-secret-value-0123456789' },
        })));
        expect(admin.rpc).toHaveBeenCalledWith('compute_staff_rankings', expect.objectContaining({ p_kind: 'month', p_force: false }));
        expect(admin.rpc).toHaveBeenCalledWith('compute_staff_rankings', expect.objectContaining({ p_kind: 'year', p_force: false }));
        expect(data.notified).toEqual({ month: { rows: 0, pushed: 0, failed: 0 }, year: { rows: 0, pushed: 0, failed: 0 } });
    });
});

describe('super-admin /admin/api/rankings', () => {
    test('only a super admin may compute or change the thresholds', async () => {
        const forbidden = { ok: false, response: new Response(JSON.stringify({ ok: false, error: 'forbidden' }), { status: 403 }) };
        jest.mocked(requireCurrentSuperAdmin).mockResolvedValue(forbidden as never);
        const admin = fakeAdmin({});
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        expect((await computePOST(createMockRequest('http://localhost/admin/api/rankings/compute', { method: 'POST', body: { period: 'month', start: '2026-11-01' } }))).status).toBe(403);
        expect((await configPOST(createMockRequest('http://localhost/admin/api/rankings/config', { method: 'POST', body: { top_size: 5 } }))).status).toBe(403);
        expect(admin.rpc).not.toHaveBeenCalled();
        expect(admin.from).not.toHaveBeenCalled();
    });

    test('compute: invalid period 400, unfinished period 409, force passes the actor', async () => {
        jest.mocked(requireCurrentSuperAdmin).mockResolvedValue({ ok: true, user: { id: 'admin-1' } } as never);
        const bad = fakeAdmin({});
        jest.mocked(getServiceClient).mockReturnValue(bad.client as never);
        await expectErrorResponse(await computePOST(createMockRequest('http://localhost/admin/api/rankings/compute', { method: 'POST', body: { period: 'month', start: '2026-11-15' } })), 400, 'invalid_period');

        const unfinished = fakeAdmin({}, { data: null, error: { message: 'RANKING_PERIOD_NOT_FINISHED' } });
        jest.mocked(getServiceClient).mockReturnValue(unfinished.client as never);
        await expectErrorResponse(await computePOST(createMockRequest('http://localhost/admin/api/rankings/compute', { method: 'POST', body: { period: 'month', start: '2026-12-01' } })), 409, 'period_not_finished');

        const forced = fakeAdmin({ staff_rankings: { data: [], error: null } }, { data: { status: 'computed', period_kind: 'month', period_start: '2026-11-01', groups: 1, published: 1, rows: 5 }, error: null });
        jest.mocked(getServiceClient).mockReturnValue(forced.client as never);
        const data = await expectSuccessResponse(await computePOST(createMockRequest('http://localhost/admin/api/rankings/compute', { method: 'POST', body: { period: 'month', start: '2026-11-01', force: true } })));
        expect(forced.rpc).toHaveBeenCalledWith('compute_staff_rankings', { p_kind: 'month', p_start: '2026-11-01', p_force: true, p_actor: 'admin-1' });
        expect(data).toMatchObject({ status: 'computed', rows: 5, notified: { rows: 0, pushed: 0, failed: 0 } });
    });

    test('config: a strict partial object; top_size above 10 is refused', async () => {
        jest.mocked(requireCurrentSuperAdmin).mockResolvedValue({ ok: true, user: { id: 'admin-1' } } as never);
        const admin = fakeAdmin({ ranking_config: { data: { month_min_reviews: 4 }, error: null } });
        jest.mocked(getServiceClient).mockReturnValue(admin.client as never);
        await expectErrorResponse(await configPOST(createMockRequest('http://localhost/admin/api/rankings/config', { method: 'POST', body: { top_size: 11 } })), 400, 'validation');
        await expectErrorResponse(await configPOST(createMockRequest('http://localhost/admin/api/rankings/config', { method: 'POST', body: { unknown: 1 } })), 400, 'validation');
        // returning_weight is 0..0.5.
        await expectErrorResponse(await configPOST(createMockRequest('http://localhost/admin/api/rankings/config', { method: 'POST', body: { returning_weight: 0.6 } })), 400, 'validation');
        await expectSuccessResponse(await configPOST(createMockRequest('http://localhost/admin/api/rankings/config', { method: 'POST', body: { returning_weight: 0 } })));
        // starts_from is the first day of a month.
        await expectErrorResponse(await configPOST(createMockRequest('http://localhost/admin/api/rankings/config', { method: 'POST', body: { starts_from: '2026-12-15' } })), 400, 'validation');
        await expectSuccessResponse(await configPOST(createMockRequest('http://localhost/admin/api/rankings/config', { method: 'POST', body: { starts_from: '2027-01-01' } })));
        expect(admin.calls).toContainEqual({ table: 'ranking_config', method: 'update', args: [expect.objectContaining({ starts_from: '2027-01-01' })] });
        const data = await expectSuccessResponse(await configPOST(createMockRequest('http://localhost/admin/api/rankings/config', { method: 'POST', body: { month_min_reviews: 4 } })));
        expect(data.config).toEqual({ month_min_reviews: 4 });
        expect(admin.calls).toContainEqual({ table: 'ranking_config', method: 'update', args: [expect.objectContaining({ month_min_reviews: 4, updated_by: 'admin-1' })] });
    });
});
