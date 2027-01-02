jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn(), hasBearerAuthorization: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(), getStaffContextForRequest: jest.fn() }));
jest.mock('@/lib/businessManagerAccess', () => ({ managerAccessToBusiness: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    checkRateLimit: jest.fn(),
    rateLimitDeniedResponse: jest.fn(() => new Response(JSON.stringify({ ok: false, error: 'rate_limit_exceeded' }), { status: 429 })),
    RateLimitConfigs: { normal: { maxRequests: 30, windowMs: 60000, perSession: true } },
}));
jest.mock('@/lib/env', () => ({ ...jest.requireActual('@/lib/env'), getSiteOrigin: () => 'https://kelchi.kg/' }));
jest.mock('@/lib/walkInQueue/queueNotifyNow', () => ({ scheduleQueueNotification: jest.fn() }));

import { NextResponse } from 'next/server';

import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { checkRateLimit, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { hasBearerAuthorization, resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';
import { scheduleQueueNotification } from '@/lib/walkInQueue/queueNotifyNow';
import {
    runQueueJoinHttp,
    runQueueLeaveHttp,
    runQueueMyHttp,
    runQueuePreviewHttp,
    runReceptionQueueActionHttp,
    runReceptionQueueAddHttp,
    runReceptionQueueCallNextHttp,
    runReceptionQueueHttp,
    runStaffDayAheadHttp,
    runStaffQueueActionHttp,
    runStaffQueueAddHttp,
    runStaffQueueCallNextHttp,
    runStaffQueueHttp,
    runStaffQueueTakeHttp,
    runStaffVisitLinkHttp,
    runVisitClaimHttp,
} from '@/lib/walkInQueue/walkInQueueHttp';

const BRANCH = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const SERVICE = '33333333-3333-4333-8333-333333333333';
const ENTRY = '44444444-4444-4444-8444-444444444444';
const KEY = '55555555-5555-4555-8555-555555555555';
const entry = { id: ENTRY, status: 'waiting', booking_id: 'booking-1' };

/** The service client: table reads by id give `rows[table]`, rpc gives `rpcResult`. */
function fakeAdmin(rows: Record<string, { biz_id: string } | null>, rpcResult: { data: unknown; error: unknown }) {
    const from = jest.fn((table: string) => {
        const chain = {
            select: jest.fn(() => chain),
            eq: jest.fn(() => chain),
            maybeSingle: jest.fn(async () => ({ data: rows[table] ?? null, error: null })),
        };
        return chain;
    });
    return { from, rpc: jest.fn().mockResolvedValue(rpcResult) };
}

const json = (url: string, body: unknown, headers: Record<string, string> = { 'Idempotency-Key': KEY }) =>
    new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const params = (values: Record<string, string>) => ({ params: Promise.resolve(values) });

let admin: ReturnType<typeof fakeAdmin>;

beforeEach(() => {
    jest.resetAllMocks();
    admin = fakeAdmin({ branches: { biz_id: 'biz-1' }, walk_in_queue_entries: { biz_id: 'biz-1' }, staff: { biz_id: 'biz-1' } },
        { data: { entry, replayed: false }, error: null });
    jest.mocked(getServiceClient).mockReturnValue(admin as never);
    jest.mocked(checkRateLimit).mockResolvedValue({ success: true, limit: 5, remaining: 4, reset: 0 });
    jest.mocked(rateLimitDeniedResponse).mockImplementation(() => NextResponse.json({ ok: false, error: 'rate_limit_exceeded' }, { status: 429 }));
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ supabase: {}, user: { id: 'client-user' }, authSource: 'bearer' } as never);
    jest.mocked(hasBearerAuthorization).mockReturnValue(false);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'manager-user', bizId: 'biz-1' } as never);
    jest.mocked(getStaffContextForRequest).mockResolvedValue({ userId: 'master-user', staffId: STAFF, bizId: 'biz-1', branchId: BRANCH } as never);
});

describe('client', () => {
    test('join needs a session', async () => {
        const denied = NextResponse.json({ ok: false, error: 'auth' }, { status: 401 });
        jest.mocked(resolveRequestAuthContext).mockResolvedValue(denied);
        expect(await runQueueJoinHttp(json('http://localhost/api/queue/join', {}))).toBe(denied);
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    test('join needs an Idempotency-Key and a valid body', async () => {
        const body = { branch_id: BRANCH, staff_id: STAFF, service_ids: [SERVICE] };
        expect((await runQueueJoinHttp(json('http://localhost/api/queue/join', body, {}))).status).toBe(400);
        expect((await runQueueJoinHttp(json('http://localhost/api/queue/join', { ...body, service_ids: [] }))).status).toBe(400);
        expect((await runQueueJoinHttp(json('http://localhost/api/queue/join', { ...body, service_ids: [SERVICE, SERVICE] }))).status).toBe(400);
        expect((await runQueueJoinHttp(json('http://localhost/api/queue/join', { ...body, client_id: STAFF }))).status).toBe(400);
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    test('join takes the business from the branch and the actor from the session, not the body', async () => {
        const response = await runQueueJoinHttp(json('http://localhost/api/queue/join',
            { branch_id: BRANCH, staff_id: null, service_ids: [SERVICE], lat: 40.5, lon: 72.8, accuracy_m: 20 }));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, data: { entry, replayed: false } });
        expect(checkRateLimit).toHaveBeenCalledWith(expect.any(Request), { maxRequests: 5, windowMs: 600000, identifier: 'client-user' }, '/api/queue/join');
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_join', {
            p_request_id: KEY, p_actor: 'client-user', p_origin: 'client_app',
            p_payload: { biz_id: 'biz-1', branch_id: BRANCH, staff_id: null, service_ids: [SERVICE], lat: 40.5, lon: 72.8, accuracy_m: 20 },
        });
    });

    test('a client without a number is asked for one, and the number goes to the command', async () => {
        const body = { branch_id: BRANCH, staff_id: null, service_ids: [SERVICE] };
        admin.rpc.mockResolvedValueOnce({ data: null, error: { message: 'WALK_IN_PHONE_REQUIRED', code: 'P0001' } });
        const refused = await runQueueJoinHttp(json('http://localhost/api/queue/join', body));
        expect(refused.status).toBe(400);
        expect((await refused.json()).error).toBe('client_phone_required');
        expect((await runQueueJoinHttp(json('http://localhost/api/queue/join', { ...body, client_phone: ' +996700111222 ' }))).status).toBe(200);
        expect(admin.rpc.mock.calls.at(-1)![1].p_payload).toEqual({
            biz_id: 'biz-1', branch_id: BRANCH, staff_id: null, service_ids: [SERVICE], lat: null, lon: null, accuracy_m: null, client_phone: '+996700111222',
        });
        expect((await runQueueJoinHttp(json('http://localhost/api/queue/join', { ...body, client_phone: '9'.repeat(40) }))).status).toBe(400);
    });

    test('the website session joins as client_web; the join budget is per account', async () => {
        jest.mocked(resolveRequestAuthContext).mockResolvedValue({ supabase: {}, user: { id: 'client-user' }, authSource: 'cookie' } as never);
        jest.mocked(checkRateLimit).mockResolvedValue({ success: false, limit: 5, remaining: 0, reset: 0, retryAfter: 300 });
        expect((await runQueueJoinHttp(json('http://localhost/api/queue/join', { branch_id: BRANCH, staff_id: null, service_ids: [SERVICE] }))).status).toBe(429);
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    test('a closed or unknown branch is 404 before any command', async () => {
        admin = fakeAdmin({ branches: null }, { data: null, error: null });
        jest.mocked(getServiceClient).mockReturnValue(admin as never);
        expect((await runQueueJoinHttp(json('http://localhost/api/queue/join', { branch_id: BRANCH, staff_id: null, service_ids: [SERVICE] }))).status).toBe(404);
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    test('preview: a master or «any master», repeated service_id', async () => {
        admin.rpc.mockResolvedValue({ data: { available: true, staff_id: STAFF, position: 2, waiting_count: 1, eta_start: 'x', options: [] }, error: null });
        const ok = await runQueuePreviewHttp(new Request(`http://localhost/api/queue/preview?branch_id=${BRANCH}&any=1&service_id=${SERVICE}`));
        expect(ok.status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_preview', expect.objectContaining({ p_staff: null, p_service_ids: [SERVICE], p_origin: 'client_app' }));
        expect((await runQueuePreviewHttp(new Request(`http://localhost/api/queue/preview?branch_id=${BRANCH}&service_id=${SERVICE}`))).status).toBe(400);
        expect((await runQueuePreviewHttp(new Request(`http://localhost/api/queue/preview?branch_id=${BRANCH}&staff_id=${STAFF}&any=1&service_id=${SERVICE}`))).status).toBe(400);
    });

    test('my tickets and leave act as the session user', async () => {
        admin.rpc.mockResolvedValueOnce({ data: [entry], error: null });
        expect(await (await runQueueMyHttp(new Request('http://localhost/api/queue/my'))).json()).toEqual({ ok: true, data: { items: [entry] } });
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_client_entries', { p_client: 'client-user' });
        // An open page asks every 15 seconds: no command of the shared limiter.
        expect(checkRateLimit).not.toHaveBeenCalled();
        admin.rpc.mockResolvedValueOnce({ data: { entry: { ...entry, status: 'left' }, changed: true, moved: false, conflict: null, notify_event_id: null }, error: null });
        const left = await runQueueLeaveHttp(json(`http://localhost/api/queue/${ENTRY}/leave`, {}), params({ id: ENTRY }));
        expect((await left.json()).data.entry.status).toBe('left');
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_command_recorded', { p_entry_id: ENTRY, p_action: 'leave', p_actor: 'client-user', p_as: 'client' });
    });

    test('another client\'s ticket is the same 404 as a missing one', async () => {
        admin.rpc.mockResolvedValue({ data: null, error: { message: 'WALK_IN_NOT_FOUND', code: 'P0002' } });
        expect((await runQueueLeaveHttp(json(`http://localhost/api/queue/${ENTRY}/leave`, {}), params({ id: ENTRY }))).status).toBe(404);
    });
});

describe('reception', () => {
    test('the website acts in its current business: another business\'s branch is 404', async () => {
        jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'manager-user', bizId: 'biz-2' } as never);
        expect((await runReceptionQueueHttp(new Request(`http://localhost/api/dashboard/queue?branch_id=${BRANCH}`))).status).toBe(404);
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    test('the reception screen of a branch', async () => {
        admin.rpc.mockResolvedValue({ data: { queue_day: '2026-12-04', settings: {}, staff: [] }, error: null });
        expect((await runReceptionQueueHttp(new Request(`http://localhost/api/dashboard/queue?branch_id=${BRANCH}`))).status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_staff_queue', { p_biz: 'biz-1', p_branch: BRANCH, p_staff: null, p_actor: 'manager-user', p_as: 'reception' });
    });

    test('the app (Bearer) must manage the business of the target', async () => {
        jest.mocked(hasBearerAuthorization).mockReturnValue(true);
        jest.mocked(managerAccessToBusiness).mockResolvedValue('none');
        expect((await runReceptionQueueActionHttp(json(`http://localhost/api/dashboard/queue/${ENTRY}/call`, {}), params({ id: ENTRY }), 'call')).status).toBe(403);
        expect(admin.rpc).not.toHaveBeenCalled();
        jest.mocked(managerAccessToBusiness).mockResolvedValue('manager');
        admin.rpc.mockResolvedValue({ data: { entry: { ...entry, status: 'called' }, changed: true, moved: true, conflict: null, notify_event_id: 'event-1' }, error: null });
        const called = await runReceptionQueueActionHttp(json(`http://localhost/api/dashboard/queue/${ENTRY}/call`, {}), params({ id: ENTRY }), 'call');
        expect(await called.json()).toEqual({ ok: true, data: { entry: { ...entry, status: 'called' }, changed: true, moved: true, conflict: null, over_hours: false, finished: [], released: false } });
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_command_recorded', { p_entry_id: ENTRY, p_action: 'call', p_actor: 'client-user', p_as: 'reception' });
        expect(scheduleQueueNotification).toHaveBeenCalledWith('event-1');
    });

    test('«Убрать» cancels the booking: the site must say why, an installed app may not', async () => {
        admin.rpc.mockResolvedValue({ data: { entry: { ...entry, status: 'removed' }, changed: true, moved: false, conflict: null }, error: null });
        const remove = (body: unknown) => runReceptionQueueActionHttp(json(`http://localhost/api/dashboard/queue/${ENTRY}/remove`, body), params({ id: ENTRY }), 'remove');
        const refused = await remove({});
        expect(refused.status).toBe(400);
        expect((await refused.json()).error).toBe('cancel_reason_required');
        expect((await (await remove({ reason_code: 'ill' })).json()).error).toBe('cancel_reason_invalid');
        expect(admin.rpc).not.toHaveBeenCalled();
        expect((await remove({ reason_code: 'other', reason_text: 'Отключили воду' })).status).toBe(200);
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_command_recorded', {
            p_entry_id: ENTRY, p_action: 'remove', p_actor: 'manager-user', p_as: 'reception', p_reason_code: 'other', p_reason_text: 'Отключили воду',
        });
        jest.mocked(hasBearerAuthorization).mockReturnValue(true);
        jest.mocked(managerAccessToBusiness).mockResolvedValue('manager');
        expect((await remove({})).status).toBe(200);
        expect(admin.rpc.mock.calls.at(-1)![1]).not.toHaveProperty('p_reason_code');
    });

    test('adding a ticket passes the desk client and needs an Idempotency-Key', async () => {
        const body = { branch_id: BRANCH, staff_id: STAFF, service_ids: [SERVICE], client_name: 'Гость', client_phone: '+996700000000' };
        expect((await runReceptionQueueAddHttp(json('http://localhost/api/dashboard/queue', body, {}))).status).toBe(400);
        expect((await runReceptionQueueAddHttp(json('http://localhost/api/dashboard/queue', body))).status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_join', {
            p_request_id: KEY, p_actor: 'manager-user', p_origin: 'reception',
            p_payload: { biz_id: 'biz-1', branch_id: BRANCH, staff_id: STAFF, service_ids: [SERVICE], client_id: null, client_name: 'Гость', client_phone: '+996700000000' },
        });
    });

    test('an account goes with the contact it was found by; the desk add is rate limited', async () => {
        const body = { branch_id: BRANCH, staff_id: null, service_ids: [SERVICE], client_id: ENTRY, client_email: 'client@example.com' };
        expect((await runReceptionQueueAddHttp(json('http://localhost/api/dashboard/queue', body))).status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_join', expect.objectContaining({
            p_payload: { biz_id: 'biz-1', branch_id: BRANCH, staff_id: null, service_ids: [SERVICE], client_id: ENTRY, client_name: null, client_phone: null, client_email: 'client@example.com' },
        }));
        expect(checkRateLimit).toHaveBeenCalledWith(expect.any(Request), expect.objectContaining({ maxRequests: 30, identifier: 'manager-user' }), '/api/dashboard/queue');
        jest.mocked(checkRateLimit).mockResolvedValue({ success: false, limit: 30, remaining: 0, reset: 0 });
        expect((await runReceptionQueueAddHttp(json('http://localhost/api/dashboard/queue', body))).status).toBe(429);
        expect((await runStaffQueueAddHttp(json('http://localhost/api/staff/queue', { service_ids: [SERVICE] }))).status).toBe(429);
        expect(admin.rpc).toHaveBeenCalledTimes(1);
    });

    test('an unknown desk account is a localized 400, not database text', async () => {
        admin.rpc.mockResolvedValue({ data: null, error: { message: 'WALK_IN_CLIENT_UNKNOWN', code: '22023' } });
        const response = await runReceptionQueueAddHttp(json('http://localhost/api/dashboard/queue', { branch_id: BRANCH, staff_id: STAFF, service_ids: [SERVICE], client_id: ENTRY }));
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('walk_in_client_unknown');
    });

    test('too long a wait: the desk and the master are told until when, in the time of the business', async () => {
        admin.from.mockImplementation(((table: string) => {
            const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: table === 'businesses' ? { tz: 'Asia/Almaty' } : { biz_id: 'biz-1' }, error: null }) };
            return chain;
        }) as never);
        admin.rpc.mockImplementation(async (name: string) => name === 'walk_in_join'
            ? { data: null, error: { message: 'WALK_IN_WAIT_TOO_LONG', code: 'P0001' } }
            : { data: { available: false, reason: 'wait_too_long', eta_start: '2026-12-24T13:15:00+00:00', options: [] }, error: null });
        const desk = await runReceptionQueueAddHttp(json('http://localhost/api/dashboard/queue', { branch_id: BRANCH, staff_id: STAFF, service_ids: [SERVICE] }));
        const master = await runStaffQueueAddHttp(json('http://localhost/api/staff/queue', { service_ids: [SERVICE] }));
        for (const response of [desk, master]) {
            expect(response.status).toBe(409);
            expect((await response.json()).message).toContain('до 18:15');
        }
        expect(admin.rpc.mock.calls.filter(([name]) => name === 'walk_in_preview').map(([, args]) => args.p_origin)).toEqual(['reception', 'staff']);
    });

    test('«Начать» says whom it finished and that the visit goes on after hours; «Вернуть в очередь» is a command like the others', async () => {
        admin.rpc.mockResolvedValue({ data: { entry: { ...entry, status: 'serving' }, changed: true, moved: true, conflict: null, notify_event_id: null, over_hours: true, finished: [KEY], released: false }, error: null });
        const started = await runReceptionQueueActionHttp(json(`http://localhost/api/dashboard/queue/${ENTRY}/start`, {}), params({ id: ENTRY }), 'start');
        expect((await started.json()).data).toMatchObject({ over_hours: true, finished: [KEY], released: false });
        expect((await runReceptionQueueActionHttp(json(`http://localhost/api/dashboard/queue/${ENTRY}/return`, {}), params({ id: ENTRY }), 'return')).status).toBe(200);
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_command_recorded', { p_entry_id: ENTRY, p_action: 'return', p_actor: 'manager-user', p_as: 'reception' });
    });

    test('call-next is scoped by the master\'s business', async () => {
        admin.rpc.mockResolvedValue({ data: { entry, changed: true, moved: false, conflict: { booking_id: 'b2' }, notify_event_id: null }, error: null });
        const response = await runReceptionQueueCallNextHttp(json(`http://localhost/api/dashboard/queue/staff/${STAFF}/call-next`, {}), params({ staffId: STAFF }));
        expect((await response.json()).data.conflict).toEqual({ booking_id: 'b2' });
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_call_next', { p_staff_id: STAFF, p_actor: 'manager-user', p_as: 'reception' });
        expect(scheduleQueueNotification).toHaveBeenCalledWith(null);
    });

    test('call-next takes the person of the button and «Готово, следующий»; a button of before the change sends nothing', async () => {
        const url = `http://localhost/api/dashboard/queue/staff/${STAFF}/call-next`;
        admin.rpc.mockResolvedValue({ data: { entry, changed: true, moved: false, conflict: null, notify_event_id: null }, error: null });
        await runReceptionQueueCallNextHttp(json(url, { finish_id: KEY, entry_id: ENTRY }), params({ staffId: STAFF }));
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_call_next', { p_staff_id: STAFF, p_actor: 'manager-user', p_as: 'reception', p_finish: KEY, p_expected: ENTRY });
        expect((await runReceptionQueueCallNextHttp(new Request(url, { method: 'POST' }), params({ staffId: STAFF }))).status).toBe(200);
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_call_next', { p_staff_id: STAFF, p_actor: 'manager-user', p_as: 'reception' });
        for (const body of [{ entry_id: 'somebody' }, { staff_id: STAFF }, { finish_id: 'yes' }, { finish: true }]) {
            expect((await runReceptionQueueCallNextHttp(json(url, body), params({ staffId: STAFF }))).status).toBe(400);
        }
        expect((await runReceptionQueueCallNextHttp(new Request(url, { method: 'POST', body: '{' }), params({ staffId: STAFF }))).status).toBe(400);
        expect(admin.rpc).toHaveBeenCalledTimes(2);
    });

    test('who is still ahead of a master, before the shift is closed; only in the own business', async () => {
        const ahead = { waiting: 2, booked_ahead: 1, next_booking_at: '2026-12-24T09:30:00+00:00' };
        const read = () => runStaffDayAheadHttp(new Request(`http://localhost/api/dashboard/queue/staff/${STAFF}`), params({ staffId: STAFF }));
        admin.rpc.mockResolvedValue({ data: ahead, error: null });
        expect(await (await read()).json()).toEqual({ ok: true, data: ahead });
        expect(admin.rpc).toHaveBeenCalledWith('staff_day_ahead', { p_staff: STAFF });
        admin.rpc.mockResolvedValue({ data: null, error: { message: 'db down' } });
        expect((await read()).status).toBe(500);
        jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'manager-user', bizId: 'biz-2' } as never);
        admin.rpc.mockClear();
        expect((await read()).status).toBe(404);
        expect(admin.rpc).not.toHaveBeenCalled();
    });
});

describe('master', () => {
    test('the master reads and calls only through the own staff context', async () => {
        admin.rpc.mockResolvedValue({ data: { queue_day: '2026-12-04', settings: {}, staff: [] }, error: null });
        await runStaffQueueHttp(new Request('http://localhost/api/staff/queue'));
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_staff_queue', { p_biz: 'biz-1', p_branch: null, p_staff: STAFF, p_actor: 'master-user', p_as: 'staff' });
        admin.rpc.mockResolvedValue({ data: { entry, changed: true, moved: false, conflict: null, notify_event_id: null }, error: null });
        await runStaffQueueCallNextHttp(json('http://localhost/api/staff/queue/call-next', {}));
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_call_next', { p_staff_id: STAFF, p_actor: 'master-user', p_as: 'staff' });
        await runStaffQueueActionHttp(json(`http://localhost/api/staff/queue/${ENTRY}/done`, {}), params({ id: ENTRY }), 'done');
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_command_recorded', { p_entry_id: ENTRY, p_action: 'done', p_actor: 'master-user', p_as: 'staff' });
        await runStaffQueueActionHttp(json(`http://localhost/api/staff/queue/${ENTRY}/return`, {}), params({ id: ENTRY }), 'return');
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_command_recorded', { p_entry_id: ENTRY, p_action: 'return', p_actor: 'master-user', p_as: 'staff' });
        await runStaffQueueCallNextHttp(json('http://localhost/api/staff/queue/call-next', { finish_id: KEY, entry_id: ENTRY }));
        expect(admin.rpc).toHaveBeenLastCalledWith('walk_in_call_next', { p_staff_id: STAFF, p_actor: 'master-user', p_as: 'staff', p_finish: KEY, p_expected: ENTRY });
    });

    test('the master adds to the own queue in the branch of the context', async () => {
        await runStaffQueueAddHttp(json('http://localhost/api/staff/queue', { service_ids: [SERVICE] }));
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_join', {
            p_request_id: KEY, p_actor: 'master-user', p_origin: 'staff',
            p_payload: { biz_id: 'biz-1', branch_id: BRANCH, staff_id: STAFF, service_ids: [SERVICE], client_id: null, client_name: null, client_phone: null },
        });
        expect((await runStaffQueueAddHttp(json('http://localhost/api/staff/queue', { service_ids: [SERVICE], staff_id: STAFF }))).status).toBe(400);
    });
});

describe('«Принять клиента» and the QR of a visit (docs/WALK_IN_QUEUE.md §17)', () => {
    const TAKE = 'http://localhost/api/staff/queue/take';
    const TOKEN = 'a'.repeat(43);

    test('the visit is of the master who asks; a master named in the body is refused', async () => {
        admin.rpc.mockResolvedValue({ data: { entry, changed: true, moved: false, conflict: null, notify_event_id: null, replayed: false }, error: null });
        expect((await runStaffQueueTakeHttp(json(TAKE, { service_ids: [SERVICE], staff_id: BRANCH }))).status).toBe(400);
        expect((await runStaffQueueTakeHttp(json(TAKE, { service_ids: [SERVICE] }, {}))).status).toBe(400);
        expect(admin.rpc).not.toHaveBeenCalled();
        const response = await runStaffQueueTakeHttp(json(TAKE, { service_ids: [SERVICE], client_name: 'Бакыт' }));
        expect(response.status).toBe(200);
        expect((await response.json()).data.entry).toEqual(entry);
        expect(admin.rpc).toHaveBeenCalledWith('walk_in_take', {
            p_request_id: KEY, p_actor: 'master-user', p_confirmed: false,
            p_payload: { biz_id: 'biz-1', staff_id: STAFF, service_ids: [SERVICE], client_name: 'Бакыт', client_phone: null },
        });
    });

    test('what the master should know first comes back, and nothing has begun', async () => {
        const asks = { minutes: 30, serving: { entry_id: ENTRY, client_name: 'Бакыт' } };
        admin.rpc.mockResolvedValue({ data: { entry: null, asks, replayed: false }, error: null });
        const response = await runStaffQueueTakeHttp(json(TAKE, { service_ids: [SERVICE] }));
        expect(await response.json()).toEqual({ ok: true, data: { entry: null, asks } });
    });

    test('the key of a visit is in the link only: the database keeps its hash', async () => {
        admin.rpc.mockResolvedValue({ data: '2027-01-03T10:00:00+00:00', error: null });
        const response = await runStaffVisitLinkHttp(new Request('http://localhost', { method: 'POST' }), params({ id: ENTRY }));
        const { data } = await response.json();
        expect(data.url).toMatch(/^https:\/\/kelchi\.kg\/v\/[A-Za-z0-9_-]{43}$/);
        const [name, args] = admin.rpc.mock.calls[0];
        expect(name).toBe('visit_claim_issue');
        expect(args).toEqual({ p_entry_id: ENTRY, p_actor: 'master-user', p_hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
        expect(data.url).not.toContain(args.p_hash);
    });

    test('the visit goes to the account of the session; a taken one says so', async () => {
        const mine = { status: 'yours', own_visit: false };
        admin.rpc.mockResolvedValueOnce({ data: mine, error: null });
        const claim = () => runVisitClaimHttp(json('http://localhost/api/visit/claim', { token: TOKEN }, {}));
        expect(await (await claim()).json()).toEqual({ ok: true, data: mine });
        expect(admin.rpc).toHaveBeenCalledWith('visit_claim', { p_hash: expect.stringMatching(/^[0-9a-f]{64}$/), p_user: 'client-user' });
        for (const [message, status, error] of [['VISIT_TAKEN', 409, 'visit_taken'], ['VISIT_LINK_OLD', 404, 'visit_link_old'], ['VISIT_OWN', 403, 'visit_own']] as const) {
            admin.rpc.mockResolvedValueOnce({ data: null, error: { message, code: 'P0001' } });
            const refused = await claim();
            expect([refused.status, (await refused.json()).error]).toEqual([status, error]);
        }
        expect((await runVisitClaimHttp(json('http://localhost/api/visit/claim', { token: 'short' }, {}))).status).toBe(400);
    });
});
