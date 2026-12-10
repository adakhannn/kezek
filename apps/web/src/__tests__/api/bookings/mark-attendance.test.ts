import { POST } from '@/app/api/bookings/[id]/mark-attendance/route';
import { getBizContextForManagers } from '@/lib/authBiz';
import { getServiceClient } from '@/lib/supabaseService';
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/routeParams', () => ({ getRouteParamUuid: jest.fn(async () => 'booking') }));
jest.mock('@/lib/rateLimit', () => ({ withRateLimit: jest.fn((_req,_config,handler) => handler()), RateLimitConfigs: {} }));
jest.mock('@/lib/performanceServer', () => ({ measurePerformance: jest.fn((_operation,run) => run()) }));
const admin = { rpc: jest.fn(), from: jest.fn() };
const receipt = { ok: true, status: 'paid', promotion_applied: false, subscription_applied: false, promotion_info: null };
const request = (attended=true) => POST(new Request('http://localhost/api/bookings/booking/mark-attendance', { method: 'POST', body: JSON.stringify({ attended }) }), { params: { id: 'booking' } });
beforeEach(() => { jest.clearAllMocks(); jest.mocked(getBizContextForManagers).mockResolvedValue({ bizId: 'biz', userId: 'manager' } as never); jest.mocked(getServiceClient).mockReturnValue(admin as never); admin.rpc.mockResolvedValue({ data: receipt, error: null }); });
test('applies promotion via one checked attendance command', async () => {
    const promotion_info = { title: 'Promotion', discount_percent: 10, discount_amount: 100, final_amount: 900 };
    admin.rpc.mockResolvedValue({ data: { ...receipt, promotion_applied: true, promotion_info }, error: null });
    const res = await request(); expect(res.status).toBe(200); expect(await res.json()).toMatchObject({ ok: true, status: 'paid', promotion_applied: true, promotion_info });
    expect(admin.rpc).toHaveBeenCalledWith('mark_booking_attendance_command', { p_booking_id: 'booking', p_biz_id: 'biz', p_actor_id: 'manager', p_attended: true }); expect(admin.from).not.toHaveBeenCalled();
});
test('marks no_show without a benefit', async () => { admin.rpc.mockResolvedValue({ data: { ...receipt, status: 'no_show' }, error: null }); const res = await request(false); expect(res.status).toBe(200); expect(await res.json()).toMatchObject({ status: 'no_show', subscription_applied: false }); });
test('future booking is rejected by locked SQL validation', async () => { admin.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'BOOKING_NOT_IN_PAST' } }); const res = await request(); expect(res.status).toBe(400); expect((await res.json()).message).toContain('прошедших'); });
test('exact paid replay returns the persisted receipt, still checked under lock', async () => { const a = await (await request()).json(), b = await (await request()).json(); expect(a).toEqual(b); expect(admin.rpc).toHaveBeenCalledTimes(2); expect(admin.from).not.toHaveBeenCalled(); });
test('foreign business is403', async () => { admin.rpc.mockResolvedValue({ data: null, error: { code: '42501' } }); expect((await request()).status).toBe(403); });
test('package receipt keeps subscription flag and plan title', async () => { admin.rpc.mockResolvedValue({ data: { ...receipt, subscription_applied: true, promotion_info: { title: '5 визитов', final_amount: 500, discount_percent: 0, discount_amount: 0 } }, error: null }); const body = await (await request()).json(); expect(body).toMatchObject({ subscription_applied: true, promotion_applied: false, promotion_info: { title: '5 визитов', final_amount: 500 } }); });
test('without a benefit the response never invents a subscription', async () => { expect(await (await request()).json()).toMatchObject({ subscription_applied: false, promotion_applied: false, promotion_info: null }); });
test('package replay preserves applied fields instead of reporting them as unapplied', async () => { admin.rpc.mockResolvedValue({ data: { ...receipt, subscription_applied: true, promotion_info: { title: 'Existing package', final_amount: 0 } }, error: null }); expect(await (await request()).json()).toMatchObject({ subscription_applied: true, promotion_info: { title: 'Existing package' } }); });
test('contradictory terminal or ledger status is409, not success with a different status', async () => { admin.rpc.mockResolvedValue({ data: null, error: { code: '40001', message: 'BOOKING_FINANCIAL_REVIEW_REQUIRED' } }); expect((await request(false)).status).toBe(409); expect(admin.from).not.toHaveBeenCalled(); });
// 20261226090600: the refusal is PT409 (PostgREST re-ran the 40001 one without end: the request hung 126 s and ended 500).
test.each([true, false])('a booking with a shift line (PT409 review required) is one call and 409, attended=%s', async attended => {
    admin.rpc.mockResolvedValue({ data: null, error: { code: 'PT409', message: 'BOOKING_FINANCIAL_REVIEW_REQUIRED' } });
    const res = await request(attended); expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, error: 'validation' });
    expect(admin.rpc).toHaveBeenCalledTimes(1); expect(admin.from).not.toHaveBeenCalled();
});
test('missing function is500 and never falls back to direct booking UPDATE', async () => { admin.rpc.mockResolvedValue({ data: null, error: { code: '42883', message: 'function does not exist' } }); expect((await request()).status).toBe(500); expect(admin.from).not.toHaveBeenCalled(); });
