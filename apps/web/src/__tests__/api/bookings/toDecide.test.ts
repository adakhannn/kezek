/** GET /api/bookings/to-decide: «Нужно решить» (docs/EXPLICIT_STAFF_SCHEDULES.md). */
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { GET } from '@/app/api/bookings/to-decide/route';
import { logError } from '@/lib/log';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

const BIZ = '33333333-3333-4333-8333-333333333333';
const STAFF = '11111111-1111-4111-8111-111111111111';
const booking = {
    id: 'b1', start_at: '2099-01-10T05:00:00Z', end_at: '2099-01-10T06:00:00Z', timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз',
    services: [], staff_id: STAFF, branch_name: 'Центр', queue: false, can_move: true,
};
const rpc = jest.fn();
const get = (query: string) => GET(new Request(`http://localhost/api/bookings/to-decide${query}`));

beforeEach(() => {
    jest.clearAllMocks();
    rpc.mockResolvedValue({ data: { bookings: [booking], total: 1 }, error: null });
    jest.mocked(getServiceClient).mockReturnValue({ rpc } as never);
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: 'user-1' } } as never);
});

test('asks the database as the signed-in person, for the business or one master', async () => {
    const response = await get(`?biz_id=${BIZ}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, bookings: [booking], total: 1 });
    expect(rpc).toHaveBeenLastCalledWith('bookings_to_decide', { p_actor: 'user-1', p_biz: BIZ });
    await get(`?biz_id=${BIZ}&staff_id=${STAFF}`);
    expect(rpc).toHaveBeenLastCalledWith('bookings_to_decide', { p_actor: 'user-1', p_biz: BIZ, p_staff: STAFF });
});

test.each(['', '?biz_id=x', `?biz_id=${BIZ}&staff_id=x`])('refuses %j before the database', async (query) => {
    expect((await get(query)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
});

test('a guest gets the refusal of the sign-in check', async () => {
    jest.mocked(resolveRequestAuthContext).mockResolvedValue(new Response(null, { status: 401 }) as never);
    expect((await get(`?biz_id=${BIZ}`)).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
});

test('a database failure is logged and told in plain words', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'function public.bookings_to_decide not found' } });
    const response = await get(`?biz_id=${BIZ}`);
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('bookings_to_decide');
    expect(logError).toHaveBeenCalled();
});
