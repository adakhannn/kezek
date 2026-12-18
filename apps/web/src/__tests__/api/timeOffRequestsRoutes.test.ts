/**
 * «Попросить выходной» (schedule step 9, 20261231360000), HTTP: the master's list, request and withdrawal; the owner's list and
 * decision. The actor always comes from the session; the SQL refusals map to codes and localized messages; an approval over bookings
 * answers the conflict list; queued notices are sent after a command.
 */
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(), getStaffContextForRequest: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/notifications/dayOffNotificationOutbox', () => ({ scheduleDayOffNotifications: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    RateLimitConfigs: { normal: { maxRequests: 30, windowMs: 60000, perSession: true } },
    withRateLimit: jest.fn(async (_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
}));
jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn() }));

import { serverStaffKy } from '@/app/_components/i18n/dictionaries/serverStaff.ky';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import * as decideRoute from '@/app/api/dashboard/schedule/time-off-requests/[id]/route';
import * as ownerRoute from '@/app/api/dashboard/schedule/time-off-requests/route';
import * as cancelRoute from '@/app/api/staff/me/time-off-requests/[id]/cancel/route';
import * as staffRoute from '@/app/api/staff/me/time-off-requests/route';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { scheduleDayOffNotifications } from '@/lib/notifications/dayOffNotificationOutbox';
import { getServiceClient } from '@/lib/supabaseService';

const { getLocaleFromCookieServer } = jest.requireMock('@/lib/cookies');

const BIZ = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const OWNER = '44444444-4444-4444-8444-444444444444';
const REQ = '55555555-5555-4555-8555-555555555555';
const BOOKING = '66666666-6666-4666-8666-666666666666';

type Rpc = jest.Mock<Promise<{ data: unknown; error: { message: string; code?: string; details?: unknown } | null }>, [string, Record<string, unknown>]>;
let rpc: Rpc;
let rows: Array<Record<string, unknown>>;
let tableError: { code: string } | null;
const calls: Array<{ table: string; filters: string[] }> = [];

const row = (status = 'pending', extra: Record<string, unknown> = {}) => ({
    id: REQ, staff_id: STAFF, date_from: '2099-01-10', date_to: '2099-01-12', comment: 'Свадьба', status,
    created_at: '2099-01-01T10:00:00Z', decided_at: null, decision_note: null, ...extra,
});

function fakeAdmin() {
    return {
        rpc,
        from: jest.fn((table: string) => {
            const call = { table, filters: [] as string[] };
            calls.push(call);
            const chain: Record<string, unknown> = {};
            for (const method of ['select', 'eq', 'in', 'gte', 'or', 'order', 'limit']) {
                chain[method] = jest.fn((...args: unknown[]) => { call.filters.push(`${method}:${args.map(String).join(',')}`); return chain; });
            }
            chain.single = jest.fn(async () => ({ data: { tz: 'Asia/Bishkek' }, error: null }));
            chain.then = (resolve: (value: unknown) => unknown) => resolve(table === 'staff'
                ? { data: [{ id: STAFF, full_name: 'Айбек' }], error: null }
                : { data: tableError ? null : rows, error: tableError });
            return chain;
        }),
    };
}

const post = (url: string, body?: unknown) => new Request(`http://localhost${url}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const get = (url: string) => new Request(`http://localhost${url}`);
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
    jest.clearAllMocks();
    calls.length = 0;
    process.env.SCHEDULE_V2_ENABLED = 'true';
    rows = [row()];
    tableError = null;
    rpc = jest.fn(async () => ({ data: row(), error: null }));
    (getServiceClient as jest.Mock).mockReturnValue(fakeAdmin());
    (getStaffContextForRequest as jest.Mock).mockResolvedValue({ userId: USER, staffId: STAFF, bizId: BIZ });
    (getBizContextForManagers as jest.Mock).mockResolvedValue({ userId: OWNER, bizId: BIZ });
    getLocaleFromCookieServer.mockResolvedValue('ru');
});

describe('master', () => {
    test('lists his own requests of his own card, with today', async () => {
        const response = await staffRoute.GET(get('/api/staff/me/time-off-requests'));
        const body = await response.json();
        expect(response.status).toBe(200);
        expect(body.data.items).toEqual([expect.objectContaining({ id: REQ, staffId: STAFF, from: '2099-01-10', to: '2099-01-12', status: 'pending', comment: 'Свадьба' })]);
        expect(body.data.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const read = calls.find((call) => call.table === 'staff_time_off_requests');
        expect(read?.filters).toEqual(expect.arrayContaining([`eq:biz_id,${BIZ}`, `eq:staff_id,${STAFF}`]));
    });

    test('a pending request whose days passed is expired', async () => {
        rows = [row('pending', { date_from: '2000-01-01', date_to: '2000-01-02' })];
        const body = await (await staffRoute.GET(get('/api/staff/me/time-off-requests'))).json();
        expect(body.data.items[0].status).toBe('expired');
    });

    test('asks with the session as the actor and sends the owner notice', async () => {
        const response = await staffRoute.POST(post('/api/staff/me/time-off-requests', { from: '2099-01-10', to: '2099-01-12', comment: '  Свадьба ' }));
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('request_staff_time_off', {
            p_actor: USER, p_biz: BIZ, p_staff: STAFF, p_from: '2099-01-10', p_to: '2099-01-12', p_comment: 'Свадьба',
        });
        expect(scheduleDayOffNotifications).toHaveBeenCalledTimes(1);
    });

    test.each([
        [{ from: '2000-01-01', to: '2000-01-02' }],
        [{ from: '2099-01-12', to: '2099-01-10' }],
        [{ from: '2099-01-01', to: '2099-06-01' }],
        [{ from: '2099-01-10', to: '2099-01-10', comment: 'x'.repeat(241) }],
        [{ from: '2099-01-10', to: '2099-01-10', staffId: STAFF }],
    ])('refuses invalid input before the database: %j', async (input) => {
        const response = await staffRoute.POST(post('/api/staff/me/time-off-requests', input));
        expect(response.status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each([
        ['TIME_OFF_REQUEST_OVERLAP', 409, 'time_off_request_overlap', 'server.staff.timeOffRequestOverlap'],
        ['TIME_OFF_REQUEST_ALREADY_OFF', 409, 'time_off_request_already_off', 'server.staff.timeOffRequestAlreadyOff'],
        ['TIME_OFF_REQUEST_LIMIT', 409, 'time_off_request_limit', 'server.staff.timeOffRequestLimit'],
        ['TIME_OFF_REQUEST_FORBIDDEN', 403, 'forbidden', 'server.staff.timeOffRequestForbidden'],
    ] as const)('%s answers %i in the language of the request', async (message, status, code, key) => {
        rpc.mockResolvedValue({ data: null, error: { message, code: message === 'TIME_OFF_REQUEST_FORBIDDEN' ? '42501' : 'PT409' } });
        getLocaleFromCookieServer.mockResolvedValue('ky');
        const response = await staffRoute.POST(post('/api/staff/me/time-off-requests', { from: '2099-01-10', to: '2099-01-12' }));
        const body = await response.json();
        expect(response.status).toBe(status);
        expect(body.error).toBe(code);
        expect(body.message).toBe(serverStaffKy[key]);
        expect(scheduleDayOffNotifications).not.toHaveBeenCalled();
    });

    test('withdraws his request', async () => {
        rpc.mockResolvedValue({ data: row('cancelled', { decided_at: '2099-01-02T00:00:00Z' }), error: null });
        const response = await cancelRoute.POST(post(`/api/staff/me/time-off-requests/${REQ}/cancel`, {}), params(REQ));
        expect(response.status).toBe(200);
        expect((await response.json()).data.status).toBe('cancelled');
        expect(rpc).toHaveBeenCalledWith('cancel_staff_time_off_request', { p_actor: USER, p_biz: BIZ, p_request: REQ });
    });

    test('a database without the migration answers 503', async () => {
        tableError = { code: '42P01' };
        expect((await staffRoute.GET(get('/api/staff/me/time-off-requests'))).status).toBe(503);
    });

    test('the feature off answers 503 before auth', async () => {
        process.env.SCHEDULE_V2_ENABLED = 'false';
        expect((await staffRoute.POST(post('/api/staff/me/time-off-requests', { from: '2099-01-10', to: '2099-01-10' }))).status).toBe(503);
        expect(getStaffContextForRequest).not.toHaveBeenCalled();
    });
});

describe('owner', () => {
    test('lists the pending requests of the business with names', async () => {
        const body = await (await ownerRoute.GET(get('/api/dashboard/schedule/time-off-requests'))).json();
        expect(body.data.items).toEqual([expect.objectContaining({ id: REQ, staffName: 'Айбек', status: 'pending' })]);
        const read = calls.find((call) => call.table === 'staff_time_off_requests');
        expect(read?.filters).toEqual(expect.arrayContaining([`eq:biz_id,${BIZ}`, 'eq:status,pending']));
    });

    test('another business on screen is refused', async () => {
        const request = new Request('http://localhost/api/dashboard/schedule/time-off-requests', { headers: { 'X-Kezek-Biz-Id': OWNER } });
        expect((await ownerRoute.GET(request)).status).toBe(409);
    });

    test('approves through the command and reports the bookings left to decide', async () => {
        rpc.mockResolvedValue({ data: { ok: true, request: row('approved', { decided_at: '2099-01-02T00:00:00Z' }), absence: { ok: true, open_bookings: 2 } }, error: null });
        const response = await decideRoute.POST(post(`/api/dashboard/schedule/time-off-requests/${REQ}`, { decision: 'approve', closeWithBookings: true }), params(REQ));
        const body = await response.json();
        expect(response.status).toBe(200);
        expect(body.data).toEqual({ request: expect.objectContaining({ status: 'approved', staffName: 'Айбек' }), openBookings: 2 });
        expect(rpc).toHaveBeenCalledWith('decide_staff_time_off_request', {
            p_actor: OWNER, p_biz: BIZ, p_request: REQ, p_approve: true, p_note: null, p_close_with_bookings: true, p_confirm_over_rule: false,
        });
        expect(scheduleDayOffNotifications).toHaveBeenCalledTimes(1);
    });

    test('a decline never closes days, whatever the body says', async () => {
        rpc.mockResolvedValue({ data: { ok: true, request: row('declined', { decided_at: '2099-01-02T00:00:00Z', decision_note: 'Нет' }), absence: null }, error: null });
        await decideRoute.POST(post(`/api/dashboard/schedule/time-off-requests/${REQ}`, { decision: 'decline', note: ' Нет ', closeWithBookings: true }), params(REQ));
        expect(rpc).toHaveBeenCalledWith('decide_staff_time_off_request', expect.objectContaining({ p_approve: false, p_note: 'Нет', p_close_with_bookings: false }));
    });

    test('bookings in the way answer the conflict list, as «Не работает» does', async () => {
        rpc.mockImplementation(async (name: string) => name === 'schedule_conflict_bookings'
            ? { data: { total: 1, bookings: [{ id: BOOKING, start_at: '2099-01-11T04:00:00Z', end_at: '2099-01-11T05:00:00Z', client_name: 'Клиент', services: [] }] }, error: null }
            : { data: null, error: { message: 'SCHEDULE_BOOKING_CONFLICT', code: 'P0001', details: JSON.stringify({ total: 1, ids: [BOOKING] }) } });
        const response = await decideRoute.POST(post(`/api/dashboard/schedule/time-off-requests/${REQ}`, { decision: 'approve' }), params(REQ));
        const body = await response.json();
        expect(response.status).toBe(409);
        expect(body.message).toBe(serverStaffRu['server.staff.timeOffBookingConflict']);
        expect(scheduleDayOffNotifications).not.toHaveBeenCalled();
    });

    test('the day-off group rule is a refusal with its own code', async () => {
        rpc.mockResolvedValue({ data: { ok: false, error: 'DAY_OFF_OCCUPIED', days: [{ date: '2099-01-11', occupants: [] }] }, error: null });
        const response = await decideRoute.POST(post(`/api/dashboard/schedule/time-off-requests/${REQ}`, { decision: 'approve' }), params(REQ));
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe('day_off_occupied');
    });

    test.each([
        ['TIME_OFF_REQUEST_DECIDED', 409, 'time_off_request_decided'],
        ['TIME_OFF_REQUEST_PAST', 409, 'time_off_request_past'],
        ['TIME_OFF_REQUEST_NOT_FOUND', 404, 'not_found'],
        ['TIME_OFF_REQUEST_FORBIDDEN', 403, 'forbidden'],
    ] as const)('%s answers %i', async (message, status, code) => {
        rpc.mockResolvedValue({ data: null, error: { message, code: 'PT409' } });
        const response = await decideRoute.POST(post(`/api/dashboard/schedule/time-off-requests/${REQ}`, { decision: 'approve' }), params(REQ));
        expect(response.status).toBe(status);
        expect((await response.json()).error).toBe(code);
    });

    test('an unknown decision or id never reaches the database', async () => {
        expect((await decideRoute.POST(post(`/api/dashboard/schedule/time-off-requests/${REQ}`, { decision: 'maybe' }), params(REQ))).status).toBe(400);
        expect((await decideRoute.POST(post('/api/dashboard/schedule/time-off-requests/x', { decision: 'approve' }), params('x'))).status).toBe(404);
        expect(rpc).not.toHaveBeenCalled();
    });
});
