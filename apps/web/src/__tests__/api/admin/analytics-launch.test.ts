import { GET } from '@/app/admin/api/analytics/launch/route';
import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { countLiveBusinesses, normalizeAdminLaunchReport, normalizeAdminWeeklyBookings } from '@/lib/adminLaunchReportService';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/adminAccess', () => ({ checkCurrentUserIsSuperAdmin: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logDebug: jest.fn(), logWarn: jest.fn() }));

const getUser = jest.fn();
const rpc = jest.fn();
const call = (query = '') => GET(new Request(`http://localhost/admin/api/analytics/launch${query}`));

const report = {
    period: { from: '2026-12-07', to: '2026-12-13', tz: 'Asia/Bishkek', days: 7 },
    applications: { total: 3, pending: 2, approved: 1, rejected: 0 },
    clientAccounts: '5',
    bookings: { created: 9, online: 4, staffMade: 3, done: 6, noShow: 1 },
    businesses: { approved: 4, active: 2, quietTotal: 1, quiet: [{ id: 'b1', name: 'Quiet salon', slug: 'quiet', approvedAt: '2026-11-01T10:00:00Z' }] },
    byDay: [{ date: '2026-12-13', applications: 1, clientAccounts: 2, bookingsCreated: 3, online: 1, staffMade: 1, done: 2, noShow: 0 }],
    health: { outboxStuck: 0, outboxFailed24h: 1, cronFailed24h: 0, api5xx24h: 2 },
};

const visits = (...totals: number[]) => totals.map((total) => ({ total, online: Math.floor(total / 2) }));
/** The answer of admin_bookings_by_week: the oldest week first. */
const weekly = {
    tz: 'Asia/Bishkek',
    weeks: ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'],
    businesses: [
        { id: 'a', name: 'А', slug: 'a', inCatalog: true, weeks: visits(0, 0, 0, 0, 10, 2) },
        { id: 'b', name: 'Б', slug: 'b', inCatalog: true, weeks: visits(1, 12, 11, 10, 15, 0) },
        { id: 'c', name: 'В', slug: 'c', inCatalog: false, weeks: visits(30, 30, 9, 30, 9, 20) },
    ],
};

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser } } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
    getUser.mockResolvedValue({ data: { user: { id: 'admin-user' } }, error: null });
    jest.mocked(checkCurrentUserIsSuperAdmin).mockResolvedValue({ isSuperAdmin: true, error: null });
    rpc.mockImplementation(async (name: string) => ({ data: name === 'admin_bookings_by_week' ? weekly : report, error: null }));
    jest.mocked(getServiceClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof getServiceClient>);
});

it('denies a guest (401) and a non-super-admin (403) before the service client', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await call()).status).toBe(401);
    getUser.mockResolvedValue({ data: { user: { id: 'owner' } }, error: null });
    jest.mocked(checkCurrentUserIsSuperAdmin).mockResolvedValue({ isSuperAdmin: false, error: null });
    expect((await call()).status).toBe(403);
    expect(getServiceClient).not.toHaveBeenCalled();
});

it('answers 503 when the role lookup fails', async () => {
    jest.mocked(checkCurrentUserIsSuperAdmin).mockResolvedValue({ isSuperAdmin: false, error: { message: 'timeout' } });
    expect((await call()).status).toBe(503);
    expect(getServiceClient).not.toHaveBeenCalled();
});

it('reads 7 days by default and 30 on request', async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('admin_launch_report', { p_days: 7 });
    const body = await response.json();
    expect(body.data.clientAccounts).toBe(5);
    expect(body.data.businesses.quiet).toEqual([{ id: 'b1', name: 'Quiet salon', slug: 'quiet', approvedAt: '2026-11-01T10:00:00Z' }]);
    await call('?days=30');
    expect(rpc).toHaveBeenCalledWith('admin_launch_report', { p_days: 30 });
});

it('the visits by week: the current week and the busiest business first', async () => {
    const body = await (await call()).json();
    expect(rpc).toHaveBeenCalledWith('admin_bookings_by_week', { p_weeks: 6 });
    expect(body.data.weekly.weeks[0]).toBe('2026-12-14');
    expect(body.data.weekly.businesses.map((business: { id: string }) => business.id)).toEqual(['b', 'a', 'c']);
    expect(body.data.weekly.businesses[1]).toEqual({ id: 'a', name: 'А', inCatalog: true, weeks: visits(2, 10, 0, 0, 0, 0) });
    expect(body.data.weekly.businesses[2].inCatalog).toBe(false);
});

it('a failed count by week leaves the other numbers', async () => {
    rpc.mockImplementation(async (name: string) => (name === 'admin_bookings_by_week' ? { data: null, error: { message: 'down' } } : { data: report, error: null }));
    const response = await call();
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ clientAccounts: 5, weekly: null });
});

it('a live business has ten visits a week; the current week is not judged', () => {
    const data = normalizeAdminWeeklyBookings(weekly);
    // Last week: А 10, Б 15; В had 9. Four full weeks in a row: only Б (12, 11, 10, 15).
    expect(countLiveBusinesses(data!)).toEqual({ lastWeek: 2, fourWeeks: 1 });
    expect(normalizeAdminWeeklyBookings({ businesses: weekly.businesses })).toBeNull();
    expect(normalizeAdminWeeklyBookings({ weeks: ['2026-12-14'], businesses: [{ id: 'x', weeks: [{ total: '3' }] }, { name: 'no id' }] }))
        .toEqual({ weeks: ['2026-12-14'], businesses: [{ id: 'x', name: '', inCatalog: true, weeks: [{ total: 3, online: 0 }] }] });
});

it('rejects any other period before the report', async () => {
    expect((await call('?days=14')).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
});

it('answers 500 without the database text', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'permission denied for table secret_x', code: '42501' } });
    const response = await call();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('secret_x');
});

it('normalizes a partial answer to zeros and empty lists', () => {
    const normalized = normalizeAdminLaunchReport({ bookings: { created: '2' }, businesses: { quiet: [{ name: 'no id' }] } }, 30);
    expect(normalized.bookings).toEqual({ created: 2, online: 0, staffMade: 0, done: 0, noShow: 0 });
    expect(normalized.businesses.quiet).toEqual([]);
    expect(normalized.byDay).toEqual([]);
    expect(normalized.period.days).toBe(30);
    expect(normalized.health).toEqual({ outboxStuck: 0, outboxFailed24h: 0, cronFailed24h: 0, api5xx24h: 0 });
});
