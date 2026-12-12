import { GET } from '@/app/admin/api/analytics/launch/route';
import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { normalizeAdminLaunchReport } from '@/lib/adminLaunchReportService';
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

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser } } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
    getUser.mockResolvedValue({ data: { user: { id: 'admin-user' } }, error: null });
    jest.mocked(checkCurrentUserIsSuperAdmin).mockResolvedValue({ isSuperAdmin: true, error: null });
    rpc.mockResolvedValue({ data: report, error: null });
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
    expect(rpc).toHaveBeenLastCalledWith('admin_launch_report', { p_days: 30 });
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
