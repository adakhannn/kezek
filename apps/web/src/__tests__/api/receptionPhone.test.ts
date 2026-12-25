/**
 * The phone of whoever stands at the shared tablet, «Я у мастера», and the owner's day of the reception (docs/RECEPTION_DESK.md). What each command may do is
 * proved on a real database: scripts/sql/probe-reception-by-phone.sql.
 */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn(), resolveOptionalRequestUser: jest.fn(), hasBearerAuthorization: jest.fn(() => false) }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(async () => ({ bizId: mockBiz, userId: 'owner' })) }));
jest.mock('@/lib/staffApplicationApprovalService', () => ({ isBusinessOwner: jest.fn(async () => true) }));
jest.mock('@/lib/businessManagerAccess', () => ({ managerAccessToBusiness: jest.fn() }));
jest.mock('@/lib/walkInQueue/queueNotifyNow', () => ({ scheduleQueueNotification: jest.fn() }));
jest.mock('@/lib/serverMessages', () => ({ ...jest.requireActual('@/lib/serverMessages'), requestLocale: jest.fn(async () => 'ky') }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()), checkRateLimit: jest.fn(async () => ({ success: true })),
    checkMemoryRateLimits: jest.fn(() => ({ success: true })), getSessionRateLimitKey: jest.fn((req: Request) => req.headers.get('cookie')),
    rateLimitDeniedResponse: jest.fn(() => new Response('{}', { status: 429 })), RateLimitConfigs: { normal: {}, authenticatedIngress: {} },
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { NextResponse } from 'next/server';

import { GET as ownerDay } from '@/app/api/dashboard/reception/day/route';
import { GET as overview } from '@/app/api/dashboard/reception/route';
import { POST as here } from '@/app/api/queue/[id]/here/route';
import { DELETE as closeMine, GET as look, POST as open } from '@/app/api/queue/desk/route';
import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { checkMemoryRateLimits, checkRateLimit, withRateLimit } from '@/lib/rateLimit';
import { hashDoorCode, newDoorCode } from '@/lib/reception/device';
import { hasBearerAuthorization, resolveOptionalRequestUser, resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';
import { scheduleQueueNotification } from '@/lib/walkInQueue/queueNotifyNow';

const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const mockBiz = uuid(1);
const [BRANCH, ENTRY, EVENT] = [2, 3, 4].map(uuid);
const SECRET = 'a throwaway value of this test only, long enough';
const CODE = newDoorCode();
const READY = { status: 'ready', business_name: 'Салон', queue: true, person: null };

let answers: Record<string, (args: Record<string, unknown>) => { data?: unknown; error?: { message: string; code?: string } }>;
const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
const rpc = jest.fn((name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    return Promise.resolve({ data: null, error: null, ...answers[name]?.(args) });
});
let branches: Array<{ id: string; biz_id: string }>;
const from = (table: string) => {
    let rows: Array<{ id: string }> = table === 'businesses' ? [{ id: mockBiz, tz: 'Asia/Almaty' } as { id: string }] : branches;
    const query = { select: () => query, eq: (name: 'id', value: string) => { rows = rows.filter((row) => row[name] === value); return query; }, maybeSingle: async () => ({ data: rows[0] ?? null, error: null }) };
    return query;
};
const get = (url: string, cookie: string | null = 'sb-auth=person') => new Request(`http://localhost${url}`, { headers: cookie ? { cookie } : {} });
const post = (body: unknown) => new Request('http://localhost/api/queue/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const answer = async (response: Response) => [response.status, (await response.json() as { error?: string }).error];

beforeEach(() => {
    jest.clearAllMocks();
    calls.length = 0;
    process.env.DESK_PIN_SECRET = SECRET;
    branches = [{ id: BRANCH, biz_id: mockBiz }];
    answers = { desk_code_state: () => ({ data: READY }), desk_code_use: () => ({ data: { status: 'open' } }), desk_close_mine: () => ({ data: true }), desk_day: () => ({ data: { day: '2026-12-25' } }) };
    jest.mocked(getServiceClient).mockReturnValue({ rpc, from } as never);
    jest.mocked(resolveOptionalRequestUser).mockResolvedValue({ id: 'person' } as never);
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: 'person' } } as never);
    jest.mocked(hasBearerAuthorization).mockReturnValue(false);
});
afterAll(() => { delete process.env.DESK_PIN_SECRET; });

describe('what the phone sees', () => {
    it('asks by the hash of the code, for the account of the phone', async () => {
        const response = await look(get(`/api/queue/desk?code=${CODE.toLowerCase()}`));
        expect([response.status, response.headers.get('cache-control'), await response.json()]).toEqual([200, 'no-store', { ok: true, data: READY }]);
        expect(calls).toEqual([{ name: 'desk_code_state', args: { p_code_hash: hashDoorCode(CODE, SECRET), p_user: 'person' } }]);
    });

    it('without an account it is still told which salon this is, and nobody is looked up', async () => {
        await look(get(`/api/queue/desk?code=${CODE}`, null));
        expect(resolveOptionalRequestUser).not.toHaveBeenCalled();
        expect(calls[0].args.p_user).toBeNull();
    });

    it.each(['', 'ACDEFGHJ', '0000000000', `${CODE}A`])('«%s» cannot be a code: it is an old one, and the database is not asked', async (code) => {
        expect(await (await look(get(`/api/queue/desk?code=${code}`))).json()).toEqual({ ok: true, data: { status: 'old' } });
        expect(rpc).not.toHaveBeenCalled();
    });

    it('is asked every few seconds, so it is counted in memory only', async () => {
        await look(get(`/api/queue/desk?code=${CODE}`));
        expect(withRateLimit).not.toHaveBeenCalled();
        jest.mocked(checkMemoryRateLimits).mockReturnValueOnce({ success: false } as never);
        expect((await look(get(`/api/queue/desk?code=${CODE}`))).status).toBe(429);
        expect(calls).toHaveLength(1);
    });

    it('a server without the secret has no reception', async () => {
        delete process.env.DESK_PIN_SECRET;
        for (const response of [await look(get(`/api/queue/desk?code=${CODE}`)), await open(post({ code: CODE, as: 'client' }))]) expect(response.status).toBe(503);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('«Продолжить на планшете»', () => {
    const args = (over: object) => ({ p_code_hash: hashDoorCode(CODE, SECRET), p_user: 'person', p_as: 'client', p_number: null, p_name: null, p_phone: null, p_locale: 'ky', ...over });

    it('opens the tablet for the account of the phone, in its language', async () => {
        expect(await (await open(post({ code: CODE, as: 'client' }))).json()).toEqual({ ok: true, data: { opened: 'client' } });
        expect(calls).toEqual([{ name: 'desk_code_use', args: args({}) }]);
    });

    it('takes the name and the number of whoever has none yet', async () => {
        await open(post({ code: CODE, as: 'client', name: 'Айгуль', phone: '0555 12 34 56' }));
        expect(calls[0].args).toEqual(args({ p_name: 'Айгуль', p_phone: '0555 12 34 56' }));
    });

    it('the team chooses the number on the tablet; a wrong one opens nothing', async () => {
        await open(post({ code: CODE, as: 'work', number: 47 }));
        expect(calls[0].args).toEqual(args({ p_as: 'work', p_number: 47 }));
        answers.desk_code_use = () => ({ data: { status: 'wrong_number' } });
        const response = await open(post({ code: CODE, as: 'work', number: 48 }));
        expect(await answer(response)).toEqual([403, 'desk_number']);
    });

    it.each([{ as: 'client', user_id: 'x' }, { as: 'work' }, { as: 'work', number: 7 }, { as: 'work', number: 47, phone: '1' }, { as: 'owner' }])('%j is refused before anything is asked', async (body) => {
        expect((await open(post({ code: CODE, ...body }))).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    it.each([
        ['DESK_QR_OLD', 410, 'desk_qr_old'], ['DESK_NOT_TEAM', 403, 'desk_not_team'], ['DESK_FORBIDDEN', 403, 'forbidden'], ['DESK_TAKEN', 409, 'desk_taken'], ['DESK_ASLEEP', 409, 'desk_asleep'],
        ['DESK_NAME_REQUIRED', 400, 'client_name_required'], ['DESK_OFF', 403, 'desk_off'], ['WALK_IN_DISABLED', 403, 'walk_in_disabled'], ['WALK_IN_ALREADY_QUEUED', 409, 'walk_in_already_queued'],
        ['WALK_IN_PHONE_REQUIRED', 400, 'client_phone_required'], ['WALK_IN_PHONE_INVALID', 400, 'invalid_client_phone'],
    ])('%s → %d %s', async (message, status, code) => {
        answers.desk_code_use = () => ({ error: { message, code: 'P0001' } });
        expect(await answer(await open(post({ code: CODE, as: 'client' })))).toEqual([status, code]);
    });

    it('is counted for the account, and needs one', async () => {
        jest.mocked(checkRateLimit).mockResolvedValueOnce({ success: false } as never);
        expect((await open(post({ code: CODE, as: 'client' }))).status).toBe(429);
        expect(jest.mocked(checkRateLimit).mock.calls[0][1]).toMatchObject({ identifier: 'person' });
        jest.mocked(resolveRequestAuthContext).mockResolvedValue(NextResponse.json({ ok: false, error: 'auth' }, { status: 401 }) as never);
        for (const response of [await open(post({ code: CODE, as: 'client' })), await closeMine(post({}))]) expect(response.status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });

    it('«Закрыть» on the phone closes what this person has open', async () => {
        expect(await (await closeMine(post({}))).json()).toEqual({ ok: true, data: { closed: true } });
        expect(calls).toEqual([{ name: 'desk_close_mine', args: { p_user: 'person' } }]);
    });
});

describe('«Я у мастера»', () => {
    const say = (id = ENTRY) => here(post({}), { params: Promise.resolve({ id }) });

    it('is told to the salon at once', async () => {
        const entry = { id: ENTRY, status: 'skipped', booking_id: uuid(5), here_at: '2026-12-25T05:00:00Z' };
        answers.walk_in_client_here = () => ({ data: { entry, notify_event_id: EVENT } });
        expect(await (await say()).json()).toEqual({ ok: true, data: { entry } });
        expect(calls).toEqual([{ name: 'walk_in_client_here', args: { p_entry_id: ENTRY, p_client: 'person' } }]);
        expect(scheduleQueueNotification).toHaveBeenCalledWith(EVENT);
    });

    it.each([['WALK_IN_NOT_FOUND', 404, 'not_found'], ['WALK_IN_INVALID_TRANSITION', 409, 'walk_in_invalid_transition']])('%s → %d', async (message, status, code) => {
        answers.walk_in_client_here = () => ({ error: { message, code: 'P0001' } });
        expect(await answer(await say())).toEqual([status, code]);
        expect(scheduleQueueNotification).not.toHaveBeenCalled();
    });
});

describe('the tablets and the people for the app of the owner', () => {
    const read = async (query = `?biz_id=${mockBiz}`) => { const response = await overview(get(`/api/dashboard/reception${query}`)); return [response.status, await response.json()]; };
    const DESK = { enabled: true, devices: [], branches: [{ id: BRANCH, name: 'Центр', people: [] }], team: [], without_account: 0, openings: [], log: [] };

    it('come with the time zone of the business that is asked about, whatever business is the current one', async () => {
        answers.desk_overview = () => ({ data: DESK });
        expect(await read()).toEqual([200, { ok: true, data: { ...DESK, time_zone: 'Asia/Almaty' } }]);
        expect(isBusinessOwner).toHaveBeenCalledWith(expect.objectContaining({ userId: 'person', bizId: mockBiz }));
        expect(calls).toEqual([{ name: 'desk_overview', args: { p_biz: mockBiz, p_actor: 'person', p_label: expect.any(String) } }]);
        expect((await read(''))[0]).toBe(400);
    });

    it('a command for another business than the one that is open now changes nothing', async () => {
        const { PATCH } = await import('@/app/api/dashboard/reception/devices/[id]/route');
        const { PUT } = await import('@/app/api/dashboard/reception/people/route');
        const send = (method: string, body: unknown, biz: string) => new Request('http://localhost/api', { method, headers: { 'content-type': 'application/json', 'x-kezek-biz-id': biz }, body: JSON.stringify(body) });
        const both = (biz: string) => Promise.all([
            PATCH(send('PATCH', { action: 'disconnect' }, biz), { params: Promise.resolve({ id: ENTRY }) }), PUT(send('PUT', { branch_id: BRANCH, user_ids: [EVENT], on: true }, biz)),
        ].map(async (response) => answer(await response)));
        expect(await both(uuid(9))).toEqual([[409, 'business_mismatch'], [409, 'business_mismatch']]);
        expect(calls).toEqual([]);
        expect(await both(mockBiz)).toEqual([[200, undefined], [200, undefined]]);
        expect(calls.map(({ name }) => name).sort()).toEqual(['desk_device_change', 'set_desk_people']);
    });

    it('whoever has no reception hears only that: a business without it, somebody who is not the owner, a server without the secret', async () => {
        const nothing = [200, { ok: true, data: { enabled: false } }];
        answers.desk_overview = () => ({ data: { enabled: false } });
        expect(await read()).toEqual(nothing);
        jest.mocked(isBusinessOwner).mockResolvedValueOnce(false);
        expect(await read()).toEqual(nothing);
        delete process.env.DESK_PIN_SECRET;
        expect(await read()).toEqual(nothing);
        expect(calls).toHaveLength(1);
    });

    it('a failure is not «no reception»', async () => {
        answers.desk_overview = () => ({ error: { message: 'connection lost', code: '08006' } });
        expect(await read()).toEqual([500, expect.objectContaining({ ok: false, error: 'internal' })]);
    });
});

describe('the day of the reception for the owner', () => {
    const day = (query: string) => ownerDay(get(`/api/dashboard/reception/day${query}`));

    it('is asked again every half a minute, so it is counted in memory only', async () => {
        await day(`?branch_id=${BRANCH}`);
        expect(withRateLimit).not.toHaveBeenCalled();
        jest.mocked(checkMemoryRateLimits).mockReturnValueOnce({ success: false } as never);
        expect((await day(`?branch_id=${BRANCH}`)).status).toBe(429);
        expect(calls).toHaveLength(1);
    });

    it('is read for a branch of the own business; without a day it is today', async () => {
        expect(await (await day(`?branch_id=${BRANCH}`)).json()).toEqual({ ok: true, data: { day: '2026-12-25' } });
        await day(`?branch_id=${BRANCH}&day=2026-12-20`);
        expect(calls.map(({ args }) => args)).toEqual([null, '2026-12-20'].map((p_day) => ({ p_biz: mockBiz, p_branch: BRANCH, p_day, p_actor: 'owner' })));
    });

    it('a branch of somebody else is not found, and a day that is none is refused', async () => {
        branches = [{ id: BRANCH, biz_id: uuid(9) }];
        expect((await day(`?branch_id=${BRANCH}`)).status).toBe(404);
        branches = [{ id: BRANCH, biz_id: mockBiz }];
        expect((await day(`?branch_id=${BRANCH}&day=yesterday`)).status).toBe(400);
        expect((await day('')).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
        answers.desk_day = () => ({ error: { message: 'DESK_DAY', code: '22023' } });
        expect(await answer(await day(`?branch_id=${BRANCH}&day=2020-01-01`))).toEqual([400, 'validation']);
    });

    it('the app comes with the token of a manager of that business', async () => {
        jest.mocked(hasBearerAuthorization).mockReturnValue(true);
        jest.mocked(managerAccessToBusiness).mockResolvedValueOnce('manager' as never).mockResolvedValueOnce('none' as never);
        expect([(await day(`?branch_id=${BRANCH}`)).status, (await day(`?branch_id=${BRANCH}`)).status]).toEqual([200, 403]);
        expect(calls.map(({ args }) => args.p_actor)).toEqual(['person']);
    });
});
