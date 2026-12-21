/**
 * @jest-environment node
 */
import { createTableMock } from '../testHelpers';

import { GET } from '@/app/api/dashboard/overview/route';
import { loadDashboardHomeData } from '@/lib/dashboardHomeData';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/staffApplicationSummary', () => ({ loadStaffApplicationSummary: jest.fn(async () => ({ pending: 2 })) }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/rankings/rankingsOpen', () => ({ isBusinessInOpenRankingCity: jest.fn(async () => false) }));

const { isBusinessInOpenRankingCity } = jest.requireMock('@/lib/rankings/rankingsOpen');

const { getBizContextForManagers } = jest.requireMock('@/lib/authBiz');
const { getServiceClient } = jest.requireMock('@/lib/supabaseService');

/** A PostgREST-like builder: filters return itself; awaiting or maybeSingle gives the result. */
function query(result: { data?: unknown; count?: number | null; error?: unknown }, calls: unknown[][] = []) {
    const settled = { data: result.data ?? null, count: result.count ?? null, error: result.error ?? null };
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'gte', 'lte', 'order', 'limit']) {
        builder[method] = jest.fn((...args: unknown[]) => { calls.push([method, ...args]); return builder; });
    }
    builder.maybeSingle = jest.fn(async () => settled);
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(settled).then(resolve);
    return builder;
}

function supabaseWith(counts: Record<string, number | null>, bookingCalls: unknown[][] = []) {
    return {
        from: jest.fn((table: string) => {
            if (table === 'rating_global_config') {
                return query({ data: { staff_reviews_weight: 40, staff_productivity_weight: 30, staff_loyalty_weight: 20, staff_discipline_weight: 10, window_days: 30 } });
            }
            if (table === 'rating_biz_config') return query({ data: null });
            if (table === 'bookings') return query({ count: counts.bookings }, bookingCalls);
            return counts[table] === null ? query({ error: { message: 'timeout' } }) : query({ count: counts[table] });
        }),
    };
}

/** The service-client reads of the launch checklist: a salon where a client can book. */
function adminWith(overrides: Record<string, unknown> = {}) {
    return createTableMock({
        branches: { data: [{ id: 'b1', name: 'Центр', contact_phone: null }] },
        services: { data: [{ id: 's1', name_ru: 'Стрижка' }] },
        staff: (q) => (q.calls.some(([m, col]) => m === 'eq' && col === 'user_id')
            ? { data: null }
            : { data: [{ id: 'st1', full_name: 'Айгуль' }] }),
        branch_working_hours: { data: [{ branch_id: 'b1' }] },
        service_staff: { data: [{ service_id: 's1', staff_id: 'st1' }] },
        staff_schedule_versions: { data: [{ staff_id: 'st1' }] },
        staff_schedule_rules: { data: [{ staff_id: 'st1', kind: 'weekly', date_on: null, date_to: null }] },
        working_hours: { data: [] },
        profiles: { data: [] },
        push_tokens: { data: [] },
        ...overrides,
    } as never);
}

describe('GET /api/dashboard/overview (the /dashboard numbers for the mobile app)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        getServiceClient.mockReturnValue(adminWith());
    });

    test('the numbers of the current business, today in the business time zone', async () => {
        const bookingCalls: unknown[][] = [];
        getBizContextForManagers.mockResolvedValue({
            supabase: supabaseWith({ staff: 3, services: 5, branches: 1, bookings: 0 }, bookingCalls),
            bizId: 'biz-1',
            userId: 'u-1',
            business: { name: 'Low Fade', slug: 'low-fade', tz: 'Asia/Bishkek', rating_score: 61.5, owner_id: 'u-1' },
        });

        const response = await GET();
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body.ok).toBe(true);
        expect(body.data).toMatchObject({
            staffApplications: { pending: 2 }, bizName: 'Low Fade', timezone: 'Asia/Bishkek', bookingsToday: 0, staffActive: 3,
            servicesActive: 5, branchesCount: 1, needOnboarding: false, ratingScore: 61.5, ratingConfigScope: 'global',
            ratingWeights: { reviews: 40, productivity: 30, loyalty: 20, discipline: 10, windowDays: 30 },
            launchChecklist: { ready: true, next: 'contacts' },
            // The owner has no card of their own: «Я сам работаю мастером» is offered.
            canAddSelfAsStaff: true,
        });
        expect(body.data.launchChecklist.steps).toHaveLength(7);
        // Package 3: the link the owner shares, from the site origin (never kezek.kg).
        expect(body.data.bookingLink).toBe('https://kezek.vercel.app/b/low-fade/booking');
        expect(bookingCalls).toContainEqual(['eq', 'biz_id', 'biz-1']);
        const gte = bookingCalls.find((call) => call[0] === 'gte');
        expect(String(gte?.[2])).toMatch(/T18:00:00\.000Z$/);
    });

    test('needOnboarding follows the checklist: a service nobody performs keeps the setup on', async () => {
        getServiceClient.mockReturnValue(adminWith({ service_staff: { data: [] } }));
        getBizContextForManagers.mockResolvedValue({
            supabase: supabaseWith({ staff: 1, services: 1, branches: 1, bookings: 0 }),
            bizId: 'biz-1',
            userId: 'manager-1',
            business: { name: 'Low Fade', tz: 'Asia/Bishkek', owner_id: 'owner-1' },
        });

        const body = await (await GET()).json();

        expect(body.data).toMatchObject({ needOnboarding: true, launchChecklist: { ready: false, next: 'serviceStaff' }, canAddSelfAsStaff: false, bookingLink: null });
    });

    test('a failed count is an error, not zeros (FE-08)', async () => {
        getBizContextForManagers.mockResolvedValue({
            supabase: supabaseWith({ staff: null, services: 5, branches: 1, bookings: 2 }),
            bizId: 'biz-1',
            userId: 'u-1',
            business: { name: 'Low Fade', tz: 'Asia/Bishkek' },
        });

        const response = await GET();

        expect(response.status).toBe(500);
        expect((await response.json()).ok).toBe(false);
    });

    test('a failed checklist read is an error too', async () => {
        getServiceClient.mockReturnValue(adminWith({ branch_working_hours: { error: { message: 'timeout' } } }));
        getBizContextForManagers.mockResolvedValue({
            supabase: supabaseWith({ staff: 1, services: 1, branches: 1, bookings: 0 }),
            bizId: 'biz-1',
            userId: 'u-1',
            business: { name: 'Low Fade', tz: 'Asia/Bishkek' },
        });

        expect((await GET()).status).toBe(500);
    });

    test('the loader picks the business formula over the global one', async () => {
        const supabase = supabaseWith({ staff: 1, services: 1, branches: 1, bookings: 1 });
        supabase.from.mockImplementation((table: string) => table === 'rating_biz_config'
            ? query({ data: { staff_reviews_weight: 25, staff_productivity_weight: 25, staff_loyalty_weight: 25, staff_discipline_weight: 25, window_days: 14 } })
            : query(table === 'rating_global_config' ? { data: null } : { count: 1 }));
        const data = await loadDashboardHomeData({ supabase: supabase as never, bizId: 'biz-1', userId: 'u-1', business: { tz: null } as never }, adminWith() as never);
        expect(data).toMatchObject({ ratingConfigScope: 'biz', needOnboarding: false, ratingWeights: { windowDays: 14 }, timezone: 'Asia/Bishkek', workIndexOpen: false });
    });

    test('audit P2: workIndexOpen follows the business branches in an open ranking city', async () => {
        isBusinessInOpenRankingCity.mockResolvedValueOnce(true);
        const supabase = supabaseWith({ staff: 1, services: 1, branches: 1, bookings: 1 });
        const admin = adminWith();
        const data = await loadDashboardHomeData({ supabase: supabase as never, bizId: 'biz-1', userId: 'u-1', business: { tz: null } as never }, admin as never);
        expect(data?.workIndexOpen).toBe(true);
        expect(isBusinessInOpenRankingCity).toHaveBeenCalledWith(admin, 'biz-1');
    });

    test('review requests of 30 days (docs/REVIEW_REQUESTS.md); a failed read hides the line, not the home', async () => {
        const supabase = supabaseWith({ staff: 1, services: 1, branches: 1, bookings: 1 });
        const context = { supabase: supabase as never, bizId: 'biz-1', userId: 'u-1', business: { tz: null } as never };
        const rpc = jest.fn().mockResolvedValueOnce({ data: { asked: 4, answered: 1, days: 30 }, error: null })
            .mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout', details: null, hint: null } });
        const admin = Object.assign(adminWith(), { rpc });
        expect((await loadDashboardHomeData(context, admin as never))?.reviewRequests).toEqual({ asked: 4, answered: 1, days: 30 });
        expect(rpc).toHaveBeenCalledWith('review_request_stats', { p_biz_id: 'biz-1', p_days: 30 });
        const failed = await loadDashboardHomeData(context, admin as never);
        expect(failed).not.toBeNull();
        expect(failed?.reviewRequests).toBeNull();
    });

    test('favoritesTotal (favorites CONTRACT §3A): null while FAVORITES_ENABLED is off, the count when on, null on a failed read', async () => {
        const supabase = supabaseWith({ staff: 1, services: 1, branches: 1, bookings: 1 });
        const context = { supabase: supabase as never, bizId: 'biz-1', userId: 'u-1', business: { tz: null } as never };
        const rpc = jest.fn(async (name: string) => (name === 'business_favorite_stats'
            ? { data: { total: 7, branches: [] }, error: null }
            : { data: { asked: 0, answered: 0, days: 30 }, error: null }));
        const admin = Object.assign(adminWith(), { rpc });
        expect((await loadDashboardHomeData(context, admin as never))?.favoritesTotal).toBeNull();
        expect(rpc).not.toHaveBeenCalledWith('business_favorite_stats', expect.anything());
        process.env.FAVORITES_ENABLED = 'true';
        try {
            expect((await loadDashboardHomeData(context, admin as never))?.favoritesTotal).toBe(7);
            expect(rpc).toHaveBeenCalledWith('business_favorite_stats', { p_biz: 'biz-1' });
            rpc.mockImplementation(async () => ({ data: null, error: { message: 'timeout', code: '57014' } }) as never);
            const failed = await loadDashboardHomeData(context, admin as never);
            expect(failed).not.toBeNull();
            expect(failed?.favoritesTotal).toBeNull();
        } finally {
            delete process.env.FAVORITES_ENABLED;
        }
    });
});
