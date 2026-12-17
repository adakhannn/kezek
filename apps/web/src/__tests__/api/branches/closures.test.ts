/** /api/branches/closures: closing branches for dates (docs/EXPLICIT_STAFF_SCHEDULES.md). */
jest.mock('@/lib/authBiz', () => {
    class BizAccessError extends Error {
        constructor(public code: string) { super(code); }
    }
    return { BizAccessError, getBizContextForManagers: jest.fn() };
});
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/scheduling/config', () => ({ explicitSchedulingEnabled: jest.fn(() => true) }));
jest.mock('@/lib/rateLimit', () => ({ RateLimitConfigs: { normal: {} }, withRateLimit: (_req: unknown, _config: unknown, run: () => unknown) => run() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { GET, PATCH, POST } from '@/app/api/branches/closures/route';
import { BizAccessError, getBizContextForManagers } from '@/lib/authBiz';
import { explicitSchedulingEnabled } from '@/lib/scheduling/config';
import { getServiceClient } from '@/lib/supabaseService';

const BIZ = '33333333-3333-4333-8333-333333333333';
const B1 = '11111111-1111-4111-8111-111111111111';
const B2 = '22222222-2222-4222-8222-222222222222';
const rpc = jest.fn();
const send = (method: 'POST' | 'PATCH', body: unknown) =>
    (method === 'POST' ? POST : PATCH)(new Request('http://localhost/api/branches/closures', { method, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const list = () => GET(new Request('http://localhost/api/branches/closures'));
const dates = { from: '2099-01-01', to: '2099-01-03' };

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(explicitSchedulingEnabled).mockReturnValue(true);
    jest.mocked(getServiceClient).mockReturnValue({ rpc } as never);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'user-1', bizId: BIZ } as never);
});

test('lists the closures of the business of the signed-in manager', async () => {
    rpc.mockResolvedValue({ data: { today: '2098-12-30', items: [{ id: 'c1', branch_id: B1, branch_name: 'Центр', date_from: '2099-01-01', date_to: '2099-01-02', note: null }] }, error: null });
    expect((await (await list()).json()).data).toEqual({
        available: true, today: '2098-12-30', items: [{ id: 'c1', branchId: B1, branchName: 'Центр', from: '2099-01-01', to: '2099-01-02', note: null }],
    });
    expect(rpc).toHaveBeenCalledWith('branch_closures_for_manager', { p_actor: 'user-1', p_biz: BIZ });
});

test('on a database without closures the list says so and closing is refused in plain words', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'function public.close_branches not found' } });
    expect((await (await list()).json()).data).toEqual({ available: false, today: null, items: [] });
    const refused = await send('POST', { branchIds: 'all', ...dates });
    expect(refused.status).toBe(503);
    expect(JSON.stringify(await refused.json())).not.toContain('close_branches');
});

test('closes one branch, several or all of them', async () => {
    rpc.mockResolvedValue({ data: { ids: ['c1'], open_bookings: 0 }, error: null });
    const response = await send('POST', { branchIds: [B1, B1, B2], ...dates, note: '  Ремонт ' });
    expect((await response.json()).data).toEqual({ ids: ['c1'], openBookings: 0 });
    expect(rpc).toHaveBeenLastCalledWith('close_branches', {
        p_actor: 'user-1', p_biz: BIZ, p_branches: [B1, B2], p_from: dates.from, p_to: dates.to, p_note: 'Ремонт', p_close_with_bookings: false,
    });
    await send('POST', { branchIds: 'all', ...dates, note: ' ', closeWithBookings: true });
    expect(rpc).toHaveBeenLastCalledWith('close_branches', expect.objectContaining({ p_branches: null, p_note: null, p_close_with_bookings: true }));
});

test('bookings on these days answer 409 with the list the manager may open', async () => {
    const booking = { id: 'b1', start_at: '2099-01-01T05:00:00Z', end_at: '2099-01-01T06:00:00Z', timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз', services: [] };
    rpc.mockImplementation(async (name: string) => name === 'close_branches'
        ? { data: null, error: { code: 'P0001', message: 'SCHEDULE_BOOKING_CONFLICT', details: JSON.stringify({ total: 3, ids: ['b1'] }) } }
        : { data: [booking], error: null });
    const response = await send('POST', { branchIds: [B1], ...dates });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ ok: false, error: 'conflict', details: [booking], total: 3 });
    expect(rpc).toHaveBeenLastCalledWith('schedule_conflict_bookings', { p_actor: 'user-1', p_biz: BIZ, p_ids: ['b1'] });
});

test.each([
    ['no branches', { branchIds: [], ...dates }], ['not an id', { branchIds: ['x'], ...dates }], ['no dates', { branchIds: 'all' }],
    ['the end before the start', { branchIds: 'all', from: dates.to, to: dates.from }], ['a date that does not exist', { branchIds: 'all', from: '2099-02-30', to: '2099-03-01' }],
    ['a long reason', { branchIds: 'all', ...dates, note: 'я'.repeat(241) }], ['a wrong flag', { branchIds: 'all', ...dates, closeWithBookings: 'yes' }], ['not JSON', '{'],
])('refuses %s before the database', async (_name, body) => {
    expect((await send('POST', body)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
});

test('opens closures again', async () => {
    rpc.mockResolvedValue({ data: { opened: 2 }, error: null });
    expect((await (await send('PATCH', { ids: [B1, B2] })).json()).data).toEqual({ opened: 2 });
    expect(rpc).toHaveBeenCalledWith('open_branch_closures', { p_actor: 'user-1', p_biz: BIZ, p_ids: [B1, B2] });
    expect((await send('PATCH', { ids: [] })).status).toBe(400);
});

test.each([
    ['SCHEDULE_FORBIDDEN', 403], ['BRANCH_ALREADY_CLOSED', 409], ['BRANCH_CLOSURE_NOT_FOUND', 404], ['SCHEDULE_INVALID_BRANCH', 400], ['SCHEDULE_INVALID', 400], ['connection lost', 500],
])('answers %s of the database without its words', async (message, status) => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message } });
    const response = await send('PATCH', { ids: [B1] });
    expect(response.status).toBe(status);
    expect(JSON.stringify(await response.json())).not.toContain(message);
});

test.each([['NOT_AUTHENTICATED', 401], ['NO_BIZ_ACCESS', 403]])('%s never reaches the database', async (code, status) => {
    jest.mocked(getBizContextForManagers).mockRejectedValue(new (BizAccessError as unknown as new (code: string) => Error)(code));
    expect((await list()).status).toBe(status);
    expect((await send('POST', { branchIds: 'all', ...dates })).status).toBe(status);
    expect(rpc).not.toHaveBeenCalled();
});

test('is off together with the new schedules', async () => {
    jest.mocked(explicitSchedulingEnabled).mockReturnValue(false);
    expect((await list()).status).toBe(503);
    expect(rpc).not.toHaveBeenCalled();
});
