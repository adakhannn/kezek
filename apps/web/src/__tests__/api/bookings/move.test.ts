/** GET and POST /api/bookings/[id]/move: the business moves a booking (docs/BOOKING_CANCELLATION.md). */
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/businessManagerAccess', () => ({ managerAccessToBusiness: jest.fn(async () => 'none') }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/walkInQueue/queueNotifyNow', () => ({ scheduleQueueNotification: jest.fn() }));
jest.mock('@/lib/notifications/outboxWorkerDeps', () => ({ createBookingNotificationWorkerDeps: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn() }));
jest.mock('@/lib/notifications/ParticipantDataService', () => ({ ParticipantDataService: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    RateLimitConfigs: { normal: {} },
}));
jest.mock('@/lib/env', () => ({
    ...jest.requireActual('@/lib/env'), getEmailFrom: () => 'noreply@kezek.test',
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { strictDb, type Read, type Row } from '../strictDb';

import { GET, POST } from '@/app/api/bookings/[id]/move/route';
import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { logError } from '@/lib/log';
import { createBookingNotificationWorkerDeps } from '@/lib/notifications/outboxWorkerDeps';
import { ParticipantDataService } from '@/lib/notifications/ParticipantDataService';
import { listPushTokens } from '@/lib/pushTokens';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';
import { scheduleQueueNotification } from '@/lib/walkInQueue/queueNotifyNow';

const BOOKING = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const KEY = '33333333-3333-4333-8333-333333333333';
const REQUEST = '44444444-4444-4444-8444-444444444444';
const START = '2034-01-02T06:00:00Z';
const rpc = jest.fn();
let rows: Row[];
let administrators: Row[];
/** The booking and the administrators of its branch; a read of anything else, or of another column, is an error. */
const reads: Read[] = [];
const db = strictDb(() => ({ bookings: rows, branch_admins: administrators }), reads);
const body = { start_at: START, staff_id: STAFF, reason_code: 'master_unavailable' };
const row = { id: BOOKING, biz_id: 'biz-1', branch_id: 'branch-1', client_id: 'client-1', client_phone: '+996555000111', client_name: 'Нурия', client_email: 'typed@kezek.test' };
const nobody = { email: 'sign-in@kezek.test', notificationEmails: [], phone: '+996555000111', whatsappPhone: null, telegramId: null, notifyEmail: true, notifyWhatsApp: true, notifyTelegram: true, whatsappVerified: false, telegramVerified: false };
/** The app opened a moment ago. */
const app = () => [{ user_id: 'client-1', token: 'x', updated_at: new Date().toISOString() }];
const reach = (client: object, tokens: object[] = []) => {
    jest.mocked(ParticipantDataService).mockImplementation(() => ({ getClientData: async () => ({ ...nobody, ...client }) }) as never);
    jest.mocked(listPushTokens).mockResolvedValue(tokens as never);
};
const context = (id = BOOKING) => ({ params: Promise.resolve({ id }) });
const post = (payload: unknown, headers: Record<string, string> = { 'Idempotency-Key': KEY }) =>
    POST(new Request(`http://localhost/api/bookings/${BOOKING}/move`, { method: 'POST', headers, body: JSON.stringify(payload) }), context());
const get = (day: string) => GET(new Request(`http://localhost/api/bookings/${BOOKING}/move?day=${day}`), context());

const worker = process.env.BOOKING_NOTIFICATION_WORKER_ENABLED;
afterAll(() => { process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = worker; });
beforeEach(() => {
    jest.clearAllMocks();
    process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'true';
    rpc.mockResolvedValue({ data: { booking_id: BOOKING, moved: true, start_at: START, end_at: '2034-01-02T07:00:00Z', staff_id: STAFF, event_id: 'event-1' }, error: null });
    rows = [{ ...row, id: KEY, client_phone: 'another' }, row];
    administrators = [];
    reads.length = 0;
    jest.mocked(getServiceClient).mockReturnValue({ rpc: (...args: unknown[]) => Object.assign(Promise.resolve(rpc(...args)), { abortSignal() { return this; } }), from: db } as never);
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: 'user-1' } } as never);
    reach({}, app());
});

describe('POST', () => {
    test('one command as the signed-in person, in the booking\'s own business; the client hears at once', async () => {
        const response = await post({ ...body, reason_code: 'other', reason_text: ' Ремонт  зала ', cancel_request_id: REQUEST });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, data: { booking_id: BOOKING, start_at: START, end_at: '2034-01-02T07:00:00Z', staff_id: STAFF, moved: true } });
        expect(rpc.mock.calls).toEqual([['move_booking_by_business', {
            p_request_id: KEY, p_booking_id: BOOKING, p_biz_id: 'biz-1', p_actor_id: 'user-1', p_new_staff: STAFF, p_new_start: START,
            p_reason_code: 'other', p_reason_text: 'Ремонт зала', p_cancel_request_id: REQUEST, p_client_told: false, p_client_reachable: true,
        }]]);
        expect(scheduleQueueNotification).toHaveBeenCalledWith('event-1');
    });

    test('the message leaves right after the answer, through the real worker', async () => {
        const { scheduleQueueNotification: schedule } = jest.requireActual<typeof import('@/lib/walkInQueue/queueNotifyNow')>('@/lib/walkInQueue/queueNotifyNow');
        jest.mocked(scheduleQueueNotification).mockImplementationOnce(schedule);
        let done = () => {};
        const finished = new Promise<void>((resolve) => { done = resolve; });
        const deliveries = [{ delivery_key: 'push:hash', channel: 'push', payload: {}, status: 'pending' }];
        const store = {
            claimById: jest.fn(async (id: string) => ({ id, booking_id: BOOKING, booking_revision: 4, event_type: 'confirm', lease_token: 'lease', lease_until: '2035-01-01T00:00:00Z', prepared_at: null, attempts: 1 })),
            booking: jest.fn(async () => ({ id: BOOKING, status: 'confirmed', notification_revision: 4, start_at: START, end_at: START })),
            prepare: jest.fn(async () => undefined), deliveries: jest.fn(async () => deliveries),
            begin: jest.fn(async () => 'send'), receipt: jest.fn(async () => { deliveries[0].status = 'sent'; }), fail: jest.fn(), finish: jest.fn(async () => done()),
        };
        const send = jest.fn(async () => 'ticket');
        jest.mocked(createBookingNotificationWorkerDeps).mockReturnValue({ store, send, plan: async () => [{ key: 'push:hash', channel: 'push', payload: {} }] } as never);
        expect((await post(body)).status).toBe(200);
        await finished;
        expect(store.claimById).toHaveBeenCalledWith('event-1');
        expect(send).toHaveBeenCalledTimes(1);
        expect(store.finish).toHaveBeenLastCalledWith(expect.objectContaining({ event_type: 'confirm' }), 'sent', '', 0);
        expect(logError).not.toHaveBeenCalled();
    });

    test.each([
        ['no reason', { start_at: START, staff_id: STAFF }, 'cancel_reason_invalid'],
        ['a short text', { ...body, reason_code: 'other', reason_text: 'нет' }, 'cancel_reason_invalid'],
        ['no master', { start_at: START, reason_code: 'mistake' }, 'validation'],
        ['a broken time', { ...body, start_at: 'tomorrow' }, 'validation'],
        ['someone else\'s business', { ...body, biz_id: 'biz-2' }, 'validation'],
        ['not an object', [], 'validation'],
    ])('%s is refused before the database', async (_name, payload, error) => {
        const response = await post(payload);
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ ok: false, error });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('no key, no move', async () => {
        expect((await post(body, {})).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each([
        [{ message: 'BOOKING_FORBIDDEN', code: 'PT403' }, 403, 'forbidden'],
        [{ message: 'CANCEL_REQUEST_CLOSED', code: 'PT409' }, 409, 'cancel_request_closed'],
        [{ message: 'BOOKING_FINANCIAL_REVERSAL_REQUIRED', code: 'PT409' }, 409, 'financial_reversal_required'],
        [{ message: 'BOOKING_MOVE_PRICE_RISES', code: 'PT409' }, 409, 'move_price_rises'],
        [{ message: 'BOOKING_MOVE_CLIENT_SOON', code: 'PT409' }, 409, 'move_client_soon'],
        [{ message: 'SCHEDULE_SLOT_TAKEN', code: 'PT409' }, 409, 'booking_slot_unavailable'],
        [{ message: 'time slot is already booked', code: '23P01' }, 409, 'booking_slot_unavailable'],
        [{ message: 'staff not found or inactive', code: '22023' }, 400, 'validation'],
        [{ message: 'canceling statement due to lock timeout', code: '55P03' }, 503, 'service_unavailable'],
        [{ message: 'relation "secret" is broken', code: 'XX000' }, 500, 'internal'],
    ])('%j → %i %s', async (failure, status, error) => {
        rpc.mockResolvedValue({ data: null, error: failure });
        const response = await post({ ...body, reason_code: 'other', reason_text: 'Личное дело мастера' });
        expect(response.status).toBe(status);
        const answer = await response.json();
        expect(answer).toMatchObject({ ok: false, error });
        expect(answer.message).not.toMatch(/relation|lock timeout|staff not/);
        expect(scheduleQueueNotification).not.toHaveBeenCalled();
        // The typed reason is personal: never in a log.
        expect(JSON.stringify(jest.mocked(logError).mock.calls)).not.toContain('Личное');
    });

    test.each<[string, object, object[], object, boolean]>([
        ['an install of the app', {}, app(), {}, true],
        ['an app nobody has opened for two months', {}, [{ user_id: 'client-1', token: 'x', updated_at: '2026-01-10T00:00:00Z' }], {}, false],
        ['Telegram', { telegramId: 5, telegramVerified: true }, [], {}, true],
        ['Telegram switched off', { telegramId: 5, telegramVerified: true, notifyTelegram: false }, [], {}, false],
        ['a confirmed address', { notificationEmails: ['a@kezek.test'] }, [], {}, true],
        // Its template is the plain confirmation: nothing in it says the booking moved.
        ['WhatsApp only', { whatsappPhone: '+996555000111', whatsappVerified: true }, [], {}, false],
        ['only the sign-in address and a typed number', {}, [], {}, false],
        ['a guest', { telegramId: 5, telegramVerified: true }, [], { client_id: null }, false],
    ])('the client is reachable through %s', async (_name, client, tokens, booking, reachable) => {
        reach(client, tokens);
        rows = [{ ...row, ...booking }];
        await post(body);
        expect(rpc.mock.calls[0][1].p_client_reachable).toBe(reachable);
    });

    test('a switched-off worker reaches nobody', async () => {
        process.env.BOOKING_NOTIFICATION_WORKER_ENABLED = 'false';
        await post(body);
        expect(rpc.mock.calls[0][1].p_client_reachable).toBe(false);
    });

    test('an unknown booking and a signed-out reader', async () => {
        rows = [];
        expect((await post(body)).status).toBe(404);
        jest.mocked(resolveRequestAuthContext).mockResolvedValue(new Response(null, { status: 401 }) as never);
        expect((await post(body)).status).toBe(401);
        expect((await get('2034-01-02')).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('GET', () => {
    const options = { day: '2034-01-02', tz: 'Asia/Bishkek', start_at: START, end_at: START, staff: [{ id: STAFF, name: 'Бермет', current: true, starts: [START] }] };

    test('the free times of the day, and whether the client will hear of it', async () => {
        rpc.mockResolvedValue({ data: options, error: null });
        const response = await get('2034-01-02');
        expect(await response.json()).toEqual({ ok: true, data: { ...options, client_reachable: true, client_phone: row.client_phone } });
        expect(rpc).toHaveBeenCalledWith('booking_move_options', { p_booking_id: BOOKING, p_actor_id: 'user-1', p_day: '2034-01-02' });
    });

    test('an administrator of the branch gets the times without the number; one who also manages the business gets it', async () => {
        rpc.mockResolvedValue({ data: options, error: null });
        const number = async () => (await (await get('2034-01-02')).json()).data.client_phone;
        administrators = [{ branch_id: 'branch-1', user_id: 'somebody else' }, { branch_id: 'branch-2', user_id: 'user-1' }];
        expect(await number()).toBe(row.client_phone);
        administrators.push({ branch_id: 'branch-1', user_id: 'user-1' });
        expect(await number()).toBeNull();
        expect(reads.at(-1)).toEqual({ table: 'branch_admins', columns: 'branch_id', filters: [['eq', 'branch_id', 'branch-1'], ['eq', 'user_id', 'user-1']] });
        jest.mocked(managerAccessToBusiness).mockResolvedValueOnce('manager');
        expect(await number()).toBe(row.client_phone);
    });

    test.each(['', '2034-02-30', '2026-99-99', '02.01.2034'])('day %j is refused', async (day) => {
        expect((await get(day)).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a refusal of the database says nothing of the booking', async () => {
        rpc.mockResolvedValue({ data: null, error: { message: 'BOOKING_FORBIDDEN', code: 'PT403' } });
        const response = await get('2034-01-02');
        expect(response.status).toBe(403);
        expect(JSON.stringify(await response.json())).not.toContain('996');
        expect(reads).toEqual([]);
    });
});
