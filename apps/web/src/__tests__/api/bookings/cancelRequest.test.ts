/**
 * «Не смогу принять» and who may cancel (docs/BOOKING_CANCELLATION.md):
 *   POST /api/bookings/[id]/cancel-request, GET /api/bookings/cancel-requests, GET/PUT /api/dashboard/booking-cancel-setting.
 */
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/staffApplicationApprovalService', () => ({ isBusinessOwner: jest.fn() }));
jest.mock('@/lib/walkInQueue/queueNotifyNow', () => ({ scheduleQueueNotification: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    RateLimitConfigs: { normal: {} },
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { POST } from '@/app/api/bookings/[id]/cancel-request/route';
import { GET as LIST } from '@/app/api/bookings/cancel-requests/route';
import { GET as READ, PUT } from '@/app/api/dashboard/booking-cancel-setting/route';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import { logError } from '@/lib/log';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';
import { scheduleQueueNotification } from '@/lib/walkInQueue/queueNotifyNow';

const BOOKING = '11111111-1111-4111-8111-111111111111';
const REQUEST = '22222222-2222-4222-8222-222222222222';
const BIZ = '33333333-3333-4333-8333-333333333333';
const rpc = jest.fn();
const maybeSingle = jest.fn();
const query = { select: () => query, eq: () => query, maybeSingle };
const ids = { p_booking_id: BOOKING, p_actor_id: 'user-1' };

const post = (body: unknown, id = BOOKING) => POST(
    new Request(`http://localhost/api/bookings/${id}/cancel-request`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
    jest.clearAllMocks();
    rpc.mockResolvedValue({ data: { ok: true, already: false, event_id: 'event-1' }, error: null });
    jest.mocked(getServiceClient).mockReturnValue({ rpc, from: () => query } as never);
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: 'user-1' } } as never);
});

describe('POST /api/bookings/[id]/cancel-request', () => {
    test.each([
        [{ action: 'request', reason_code: 'other', reason_text: ' Семейные  дела ' }, 'request_booking_cancel', { ...ids, p_reason_code: 'other', p_reason_text: 'Семейные дела' }],
        [{ action: 'withdraw' }, 'withdraw_booking_cancel_request', ids],
        [{ action: 'decline', request_id: REQUEST }, 'decide_booking_cancel_request', { ...ids, p_request_id: REQUEST, p_decision: 'decline' }],
        [{ action: 'accept', request_id: REQUEST, reason_code: 'mistake' }, 'decide_booking_cancel_request', { ...ids, p_request_id: REQUEST, p_decision: 'accept', p_reason_code: 'mistake' }],
    ])('%j runs one command as the signed-in person', async (body, name, args) => {
        const response = await post(body);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, already: false });
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc).toHaveBeenCalledWith(name, args);
        // The queued message goes out right after the answer, not with the next cron run.
        expect(scheduleQueueNotification).toHaveBeenCalledWith('event-1');
    });

    test('a repeat sends nothing', async () => {
        rpc.mockResolvedValue({ data: { ok: true, already: true, event_id: null }, error: null });
        expect(await (await post({ action: 'withdraw' })).json()).toEqual({ ok: true, already: true });
        expect(scheduleQueueNotification).toHaveBeenCalledWith(null);
    });

    test.each([
        [{ action: 'request' }, 'cancel_reason_required'],
        [{ action: 'accept', request_id: REQUEST }, 'cancel_reason_required'],
        [{ action: 'request', reason_code: 'ill' }, 'cancel_reason_invalid'],
        [{ action: 'request', reason_code: 'other', reason_text: 'нет' }, 'cancel_reason_invalid'],
        [{ action: 'accept', reason_code: 'mistake' }, 'validation'],
        [{ action: 'decline', request_id: 'x' }, 'validation'],
        [{ action: 'decline', request_id: REQUEST, reason_code: 'mistake' }, 'validation'],
        [{ action: 'request', request_id: REQUEST, reason_code: 'mistake' }, 'validation'],
        [{ action: 'move', request_id: REQUEST }, 'validation'],
        [[], 'validation'],
        [null, 'validation'],
    ])('%j is a 400 %s before the database', async (body, error) => {
        const response = await post(body);
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe(error);
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each([
        ['BOOKING_FORBIDDEN', 403, 'forbidden'],
        ['BOOKING_NOT_FOUND', 404, 'not_found'],
        ['CANCEL_REQUEST_NOT_FOUND', 404, 'cancel_request_not_found'],
        ['CANCEL_REQUEST_CLOSED', 409, 'cancel_request_closed'],
        ['CANCEL_REQUEST_LIMIT', 409, 'cancel_request_limit'],
        ['CANCEL_REQUEST_NOT_POSSIBLE', 409, 'cancel_request_not_possible'],
        ['BOOKING_FINANCIAL_REVERSAL_REQUIRED', 409, 'financial_reversal_required'],
    ])('%s is a %d %s in words', async (message, status, error) => {
        rpc.mockResolvedValue({ data: null, error: { message } });
        const response = await post({ action: 'accept', request_id: REQUEST, reason_code: 'mistake' });
        expect(response.status).toBe(status);
        const body = await response.json();
        expect(body.error).toBe(error);
        expect(body.message).toMatch(/[а-я]/);
        expect(scheduleQueueNotification).not.toHaveBeenCalled();
    });

    test('a database failure is a 500 without its text, and the typed reason is not logged', async () => {
        rpc.mockResolvedValue({ data: null, error: { message: 'relation secret', code: '42P01' } });
        const response = await post({ action: 'request', reason_code: 'other', reason_text: 'Личный текст' });
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('secret');
        expect(JSON.stringify(jest.mocked(logError).mock.calls)).not.toContain('Личный текст');
    });

    test('a visitor is refused before any command', async () => {
        jest.mocked(resolveRequestAuthContext).mockResolvedValue(new Response(null, { status: 401 }) as never);
        expect((await post({ action: 'withdraw' })).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('GET /api/bookings/cancel-requests', () => {
    const list = (query: string) => LIST(new Request(`http://localhost/api/bookings/cancel-requests${query}`));
    test('the database decides what the person sees', async () => {
        rpc.mockResolvedValue({ data: [{ id: REQUEST }], error: null });
        expect(await (await list(`?biz_id=${BIZ}`)).json()).toEqual({ ok: true, requests: [{ id: REQUEST }] });
        expect(rpc).toHaveBeenCalledWith('booking_cancel_requests_open', { p_biz_id: BIZ, p_actor_id: 'user-1' });
    });
    test('needs a business; a failed read is a 500, not an empty list', async () => {
        expect((await list('')).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
        rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
        expect((await list(`?biz_id=${BIZ}`)).status).toBe(500);
    });
});

describe('GET/PUT /api/dashboard/booking-cancel-setting', () => {
    const request = (init: RequestInit = {}) => new Request('http://localhost/api/dashboard/booking-cancel-setting', init);
    const put = (body: unknown, headers: Record<string, string> = {}) => PUT(request({ method: 'PUT', body: JSON.stringify(body), headers }));
    beforeEach(() => {
        jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'owner-1', bizId: BIZ } as never);
        jest.mocked(isBusinessOwner).mockResolvedValue(true);
        maybeSingle.mockResolvedValue({ data: { booking_cancel_by: 'managers' }, error: null });
        rpc.mockResolvedValue({ data: 'masters', error: null });
    });

    test('a manager reads it, the owner may change it', async () => {
        expect(await (await READ(request())).json()).toEqual({ ok: true, cancel_by: 'managers', can_edit: true });
        jest.mocked(isBusinessOwner).mockResolvedValue(false);
        expect(await (await READ(request())).json()).toEqual({ ok: true, cancel_by: 'managers', can_edit: false });
    });

    test('the owner saves', async () => {
        expect(await (await put({ cancel_by: 'masters' })).json()).toEqual({ ok: true, cancel_by: 'masters', can_edit: true });
        expect(rpc).toHaveBeenCalledWith('set_booking_cancel_by', { p_biz_id: BIZ, p_actor_id: 'owner-1', p_value: 'masters' });
    });

    test('another business is open by now: 409, nothing is read or saved', async () => {
        const headers = { 'x-kezek-biz-id': REQUEST };
        for (const response of [await READ(request({ headers })), await put({ cancel_by: 'masters' }, headers)]) {
            expect(response.status).toBe(409);
            expect(await response.json()).toMatchObject({ ok: false, error: 'business_mismatch' });
        }
        expect(rpc).not.toHaveBeenCalled();
        expect(maybeSingle).not.toHaveBeenCalled();
        expect((await put({ cancel_by: 'masters' }, { 'x-kezek-biz-id': BIZ })).status).toBe(200);
    });

    test('nobody else does, and nothing but the two values is saved', async () => {
        for (const body of [{ cancel_by: 'all' }, {}, { cancel_by: 'masters', biz_id: BIZ }]) expect((await put(body)).status).toBe(400);
        jest.mocked(isBusinessOwner).mockResolvedValue(false);
        expect((await put({ cancel_by: 'masters' })).status).toBe(403);
        jest.mocked(getBizContextForManagers).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS', 'нет'));
        expect((await put({ cancel_by: 'masters' })).status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('ownership lost between the check and the write is still a 403; other failures are a 500', async () => {
        rpc.mockResolvedValue({ data: null, error: { message: 'BOOKING_SETTING_OWNER_ONLY' } });
        expect((await put({ cancel_by: 'masters' })).status).toBe(403);
        rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
        expect((await put({ cancel_by: 'masters' })).status).toBe(500);
        maybeSingle.mockResolvedValue({ data: null, error: { message: 'down' } });
        expect((await READ(request())).status).toBe(500);
    });
});
