import { GET } from '@/app/admin/api/funnel-analytics/route';
import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/adminAccess', () => ({ checkCurrentUserIsSuperAdmin: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logDebug: jest.fn(), logWarn: jest.fn() }));

const getUser = jest.fn();
const rpc = jest.fn();
const steps = (sessions: number[]) => ['business_view', 'branch_select', 'service_select', 'staff_select', 'slot_select', 'booking_success']
    .map((step, index) => ({ step, sessions: sessions[index], events: sessions[index] * 2 }));
const call = (query = '') => GET(new Request(`http://localhost/admin/api/funnel-analytics${query}`));

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: new Date('2026-12-13T20:30:00Z') }); // 14 Dec 02:30 in Bishkek
    jest.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser } } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
    getUser.mockResolvedValue({ data: { user: { id: 'verified-current-user' } }, error: null });
    jest.mocked(checkCurrentUserIsSuperAdmin).mockResolvedValue({ isSuperAdmin: true, error: null });
    rpc.mockResolvedValue({ data: { steps: steps([0, 0, 0, 0, 0, 0]), totalEvents: 0, period: { tz: 'Asia/Bishkek' } }, error: null });
    jest.mocked(getServiceClient).mockReturnValue({ rpc } as unknown as ReturnType<typeof getServiceClient>);
});

afterEach(() => jest.useRealTimers());

it('denies a guest before accessing server-only events', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null });
    expect((await call()).status).toBe(401);
    expect(getServiceClient).not.toHaveBeenCalled();
});

it('denies an authenticated non-super-admin without reading events', async () => {
    jest.mocked(checkCurrentUserIsSuperAdmin).mockResolvedValue({ isSuperAdmin: false, error: null });
    expect((await call()).status).toBe(403);
    expect(checkCurrentUserIsSuperAdmin).toHaveBeenCalledWith(expect.anything(), 'verified-current-user');
    expect(getServiceClient).not.toHaveBeenCalled();
});

it('fails closed with 503 when the role lookup fails', async () => {
    jest.mocked(checkCurrentUserIsSuperAdmin).mockResolvedValue({ isSuperAdmin: false, error: { message: 'role lookup failed' } });
    expect((await call()).status).toBe(503);
    expect(getServiceClient).not.toHaveBeenCalled();
});

it('defaults to the last 30 Bishkek days and aggregates in SQL, not over rows', async () => {
    const response = await call('?source=quickdesk');
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('admin_funnel_report', { p_from: '2026-11-15', p_to: '2026-12-14', p_biz_id: null, p_source: 'quickdesk' });
    const body = await response.json();
    expect(body.data.summary).toEqual({ totalViews: 0, totalBookings: 0, overallConversionRate: 0, totalEvents: 0 });
    expect(body.data.period).toEqual({ startDate: '2026-11-15', endDate: '2026-12-14', tz: 'Asia/Bishkek' });
});

it('computes step and overall conversion from distinct sessions', async () => {
    rpc.mockResolvedValue({ data: { steps: steps([2000, 1500, 1200, 900, 600, 150]), totalEvents: 12700 }, error: null });
    const body = await (await call('?startDate=2026-12-01&endDate=2026-12-13&bizId=123e4567-e89b-42d3-a456-426614174000')).json();
    expect(rpc).toHaveBeenCalledWith('admin_funnel_report', expect.objectContaining({ p_from: '2026-12-01', p_to: '2026-12-13', p_biz_id: '123e4567-e89b-42d3-a456-426614174000' }));
    expect(body.data.funnel.map((row: { conversionRate: number }) => row.conversionRate)).toEqual([0, 75, 80, 75, 66.67, 25]);
    expect(body.data.funnel[5]).toEqual(expect.objectContaining({ step: 'booking_success', uniqueSessions: 150, totalEvents: 300 }));
    expect(body.data.summary).toEqual({ totalViews: 2000, totalBookings: 150, overallConversionRate: 7.5, totalEvents: 12700 });
});

it.each([
    ['an invalid source', '?source=invalid'],
    ['a non-calendar date', '?startDate=2026-02-30'],
    ['an inverted range', '?startDate=2026-12-10&endDate=2026-12-01'],
    ['a range longer than 366 days', '?startDate=2025-01-01&endDate=2026-12-01'],
])('rejects %s before reading events', async (_name, query) => {
    expect((await call(query)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
});

it('answers 500 without the database text when the report fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'relation funnel_events secret detail', code: 'XX000' } });
    const response = await call();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('secret detail');
});
