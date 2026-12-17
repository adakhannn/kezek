/**
 * The shared /api/bookings routes under an administrator of a branch (docs/ADMINISTRATOR.md): person × route. Two doubles say what the
 * real database says: the person's own session reads no booking (branch_admins has no policy there, and must not get one), and the
 * commands admit a person by private.booking_team_access and _internal_booking_actor_allowed. The SQL itself: scripts/sql/probe-administrators.sql.
 */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn(), createRequestSupabaseClient: jest.fn(), hasBearerAuthorization: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(async () => { throw new Error('NO_BIZ_ACCESS'); }) }));
jest.mock('@/lib/businessManagerAccess', () => ({ managerAccessToBusiness: jest.fn(async () => 'none') }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn(), createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/walkInQueue/queueNotifyNow', () => ({ scheduleQueueNotification: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    checkRateLimit: jest.fn(async () => ({ success: true })), rateLimitDeniedResponse: jest.fn(), RateLimitConfigs: { normal: {} },
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { NextResponse } from 'next/server';

import { strictDb, type Read, type Row } from '../strictDb';

import { POST as cancelRequest } from '@/app/api/bookings/[id]/cancel-request/route';
import { POST as cancel } from '@/app/api/bookings/[id]/cancel/route';
import { GET as history } from '@/app/api/bookings/[id]/history/route';
import { GET as moveOptions, POST as move } from '@/app/api/bookings/[id]/move/route';
import { GET as requests } from '@/app/api/bookings/cancel-requests/route';
import { POST as create } from '@/app/api/bookings/internal/route';
import { createRequestSupabaseClient, hasBearerAuthorization, resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [HERE, THERE, FOREIGN, BOOKING, STAFF, SERVICE, REQUEST, BIZ] = [1, 2, 3, 4, 5, 6, 7, 8].map(id);
const KEY = '99999999-9999-4999-8999-999999999999';
const START = '2034-01-02T06:00:00Z';
const PHONE = '+996555123456';
const booking = { id: BOOKING, biz_id: BIZ, branch_id: HERE, status: 'confirmed', client_id: null, client_name: 'Нурия', client_phone: PHONE, client_email: null };

let actor: string | null;
let tables: Record<string, Row[]>;
let reads: Read[];
/** What the person's own session was asked for: nothing about bookings may depend on it. */
const sessionFrom = jest.fn();
const rpc = jest.fn();

const DONE: Record<string, unknown> = {
    booking_history: { created_at: START, created_by: null, events: [], request: null, actions: { can_cancel: true } },
    cancel_booking_by_business: { changed: true, already_cancelled: false },
    decide_booking_cancel_request: { already: false, event_id: null },
    booking_move_options: { day: '2034-01-02', tz: 'Asia/Bishkek', start_at: START, end_at: START, staff: [] },
    move_booking_by_business: { booking_id: BOOKING, moved: true, start_at: START, end_at: START, staff_id: STAFF, event_id: null },
    create_internal_booking_request: { booking_id: BOOKING, confirmed: true },
};
/** private.branch_administrator of the branch the command is about; nobody here manages the business. */
const holds = (person: unknown, branchId: unknown) => tables.branch_admins.some((row) => row.user_id === person && row.branch_id === branchId && row.open === true);

beforeEach(() => {
    jest.clearAllMocks();
    actor = 'here';
    reads = [];
    tables = {
        bookings: [booking],
        branch_admins: [
            { user_id: 'here', branch_id: HERE, open: true }, { user_id: 'there', branch_id: THERE, open: true },
            { user_id: 'foreign', branch_id: FOREIGN, open: true }, { user_id: 'closed', branch_id: HERE, open: false },
        ],
    };
    rpc.mockImplementation((name: string, args: Row) => {
        const branchId = name === 'create_internal_booking_request' ? (args.p_payload as Row).branch_id : tables.bookings.find((row) => row.id === args.p_booking_id)?.branch_id;
        if (name === 'booking_cancel_requests_open') return { data: holds(args.p_actor_id, HERE) ? [{ id: REQUEST }] : [], error: null };
        if (!(name in DONE)) throw new Error(`nobody expected ${name}`);
        return holds(args.p_actor_id, branchId) ? { data: DONE[name], error: null } : { data: null, error: { message: 'BOOKING_FORBIDDEN', code: '42501' } };
    });
    const service = { from: (table: string) => strictDb(() => tables, reads)(table), rpc: (...args: unknown[]) => {
        const answer = Promise.resolve().then(() => rpc(...args));
        return Object.assign(answer, { abortSignal: () => answer });
    } };
    jest.mocked(getServiceClient).mockReturnValue(service as never);
    jest.mocked(createSupabaseAdminClient).mockReturnValue(service as never);
    sessionFrom.mockImplementation(() => {
        const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: null }) };
        return query;
    });
    const session = { from: sessionFrom, rpc: jest.fn(), auth: { getUser: async () => ({ data: { user: actor ? { id: actor } : null }, error: null }) } };
    jest.mocked(createRequestSupabaseClient).mockImplementation(async () => session as never);
    jest.mocked(hasBearerAuthorization).mockReturnValue(false);
    jest.mocked(resolveRequestAuthContext).mockImplementation(async () => actor
        ? { user: { id: actor }, supabase: session, authSource: 'cookie' } as never : NextResponse.json({ ok: false, error: 'auth' }, { status: 401 }) as never);
});

const post = (body: unknown) => new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': KEY }, body: JSON.stringify(body) });
const get = (query = '') => new Request(`http://localhost/api${query}`);
const context = { params: Promise.resolve({ id: BOOKING }) };
const REASON = { reason_code: 'master_unavailable' };
const visit = { mode: 'simple', biz_id: BIZ, branch_id: HERE, staff_id: STAFF, service_id: SERVICE, start_at: START, duration_min: 30, client_id: null, client_name: 'Нурия', client_phone: null };
const byApp = (run: () => Promise<Response>) => () => { jest.mocked(hasBearerAuthorization).mockReturnValue(true); return run(); };
const cancelIt = () => cancel(post(REASON), context);

/** Each route, the command that does it, and what a person without this branch is told. */
const ROUTES: Array<[name: string, command: string, run: () => Promise<Response>, refused: number, signedOut: number]> = [
    ['cancel on the site', 'cancel_booking_by_business', cancelIt, 404, 403],
    ['cancel with a token', 'cancel_booking_by_business', byApp(cancelIt), 404, 403],
    ['move options', 'booking_move_options', () => moveOptions(get('?day=2034-01-02'), context), 403, 401],
    ['move', 'move_booking_by_business', () => move(post({ ...REASON, start_at: START, staff_id: STAFF, client_told: true }), context), 403, 401],
    ['decide a request', 'decide_booking_cancel_request', () => cancelRequest(post({ action: 'decline', request_id: REQUEST }), context), 403, 401],
    ['history', 'booking_history', () => history(get(), context), 404, 401],
    ['create', 'create_internal_booking_request', () => create(post(visit)), 403, 401],
];

describe.each(ROUTES)('%s', (_name, command, run, refused, signedOut) => {
    test('the administrator of the branch does it, as themself, without a number in the answer', async () => {
        const response = await run();
        const text = await response.text();
        expect([response.status, text]).toEqual([200, expect.any(String)]);
        expect(rpc).toHaveBeenCalledWith(command, expect.objectContaining({ p_actor_id: 'here' }));
        expect(text).not.toContain(PHONE);
        expect(sessionFrom).not.toHaveBeenCalled();
    });

    test.each(['there', 'foreign', 'closed', 'dismissed'])('%s is refused and nothing is done', async (who) => {
        actor = who;
        const response = await run();
        expect(response.status).toBe(refused);
        expect(await response.text()).not.toMatch(/Нурия|996/);
        const changed = rpc.mock.results.filter(({ type, value }) => type === 'return' && (value as { error: unknown }).error === null);
        expect(changed).toEqual([]);
    });

    test('without an account', async () => {
        actor = null;
        expect((await run()).status).toBe(signedOut);
        expect(rpc).not.toHaveBeenCalled();
    });
});

test('the open requests are those of the person\'s own branches', async () => {
    const list = async () => (await (await requests(get(`?biz_id=${BIZ}`))).json()).requests;
    expect(await list()).toEqual([{ id: REQUEST }]);
    for (actor of ['there', 'foreign', 'closed', 'dismissed']) expect(await list()).toEqual([]);
});

describe('cancelling', () => {
    test('reads four columns of the booking and no number, name or sum', async () => {
        await cancelIt();
        expect(reads).toEqual([{ table: 'bookings', columns: 'id, client_id, biz_id, status', filters: [['eq', 'id', BOOKING]] }]);
    });

    test('a stranger cannot tell a cancelled, a live and an unknown booking apart', async () => {
        actor = 'there';
        const answers: string[] = [];
        for (const rows of [[booking], [{ ...booking, status: 'cancelled' }], []]) {
            tables.bookings = rows;
            const response = await cancelIt();
            answers.push(`${response.status} ${await response.text()}`);
        }
        expect(answers[0]).toMatch(/^404 /);
        expect(new Set(answers).size).toBe(1);
    });

    test('the administrator needs a reason, and a repeat is a success', async () => {
        expect((await cancel(post({}), context)).status).toBe(400);
        expect(rpc).not.toHaveBeenCalledWith('cancel_booking_by_business', expect.anything());
        tables.bookings = [{ ...booking, status: 'cancelled' }];
        expect((await cancelIt()).status).toBe(200);
        expect(rpc).not.toHaveBeenCalledWith('cancel_booking_by_business', expect.anything());
    });
});

describe('the refusals of 20261231300000 are told in words', () => {
    const answerWith = (message: string, code: string) => rpc.mockReturnValue({ data: null, error: { message, code, details: null, hint: null } });

    test.each([['move', ROUTES[3][2]], ['create', ROUTES[6][2]]])('%s onto the own card over the daily limit of numbers', async (_name, run) => {
        answerWith('ADMINISTRATOR_PHONE_LIMIT', 'PT429');
        const response = await run();
        expect(response.status).toBe(429);
        expect(await response.json()).toMatchObject({ ok: false, error: 'phone_limit', message: expect.stringContaining('50') });
    });

    test('an account of a client is not attached by its id', async () => {
        answerWith('BOOKING_CLIENT_NOT_ALLOWED', '22023');
        const response = await create(post({ ...visit, client_id: id(9) }));
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ ok: false, error: 'booking_client_not_allowed', message: expect.stringContaining('имя и телефон') });
    });
});
