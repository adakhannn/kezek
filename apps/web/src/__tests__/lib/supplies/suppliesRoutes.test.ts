/**
 * Supplies («Закупки»), HTTP (supplies CONTRACT §3, §8): the nineteen route handlers through their route modules —
 * the SUPPLIES_ENABLED gate before auth, auth (manager vs master card), the RPC arguments, the error table in
 * ru/ky/en, camelCase shapes, the rate limit on writes and Cache-Control: private, no-store.
 */
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(), getStaffContextForRequest: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/notifications/supplyNotificationOutbox', () => ({ scheduleSupplyNotifications: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    RateLimitConfigs: { normal: { maxRequests: 30, windowMs: 60000, perSession: true } },
    withRateLimit: jest.fn(async (_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
}));
jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn() }));

import { NextResponse } from 'next/server';

import { serverSuppliesEn } from '@/app/_components/i18n/dictionaries/serverSupplies.en';
import { serverSuppliesKy } from '@/app/_components/i18n/dictionaries/serverSupplies.ky';
import { serverSuppliesRu } from '@/app/_components/i18n/dictionaries/serverSupplies.ru';
import * as historyRoundRoute from '@/app/api/dashboard/supplies/history/[roundId]/route';
import * as historyRoute from '@/app/api/dashboard/supplies/history/route';
import * as managerAlsoRoute from '@/app/api/dashboard/supplies/items/[id]/also/route';
import * as managerItemRoute from '@/app/api/dashboard/supplies/items/[id]/route';
import * as managerStatusRoute from '@/app/api/dashboard/supplies/items/[id]/status/route';
import * as managerItemsRoute from '@/app/api/dashboard/supplies/items/route';
import * as finishRoute from '@/app/api/dashboard/supplies/round/finish/route';
import * as roundRoute from '@/app/api/dashboard/supplies/round/route';
import * as startRoute from '@/app/api/dashboard/supplies/round/start/route';
import * as stopRoute from '@/app/api/dashboard/supplies/round/stop/route';
import * as managerBoardRoute from '@/app/api/dashboard/supplies/route';
import * as settingsRoute from '@/app/api/dashboard/supplies/settings/route';
import * as managerSuggestRoute from '@/app/api/dashboard/supplies/suggest/route';
import * as staffAlsoRoute from '@/app/api/staff/me/supplies/items/[id]/also/route';
import * as staffItemRoute from '@/app/api/staff/me/supplies/items/[id]/route';
import * as staffStatusRoute from '@/app/api/staff/me/supplies/items/[id]/status/route';
import * as staffItemsRoute from '@/app/api/staff/me/supplies/items/route';
import * as staffBoardRoute from '@/app/api/staff/me/supplies/route';
import * as staffSuggestRoute from '@/app/api/staff/me/supplies/suggest/route';
import { BizAccessError } from '@/lib/authDiagnostics';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { scheduleSupplyNotifications } from '@/lib/notifications/supplyNotificationOutbox';
import { withRateLimit } from '@/lib/rateLimit';
import { getServiceClient } from '@/lib/supabaseService';

const { headers } = jest.requireMock('next/headers');
const { getLocaleFromCookieServer } = jest.requireMock('@/lib/cookies');

const BIZ = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const BRANCH = '55555555-5555-4555-8555-555555555555';
const ROUND = '66666666-6666-4666-8666-666666666666';
const ITEM = '77777777-7777-4777-8777-777777777777';
const OP = '88888888-8888-4888-8888-888888888888';

type Rpc = jest.Mock<Promise<{ data: unknown; error: { message: string; code?: string } | null }>, [string, Record<string, unknown>]>;
let rpc: Rpc;

const itemRow = (extra: Record<string, unknown> = {}) => ({
    id: ITEM, round_id: ROUND, name: 'Шампунь', qty: '2 шт', note: null, urgency: 'out', status: 'pending',
    created_by_name: 'Айбек', created_by_former: false, created_by_kind: 'staff', is_own: true, requesters_count: 2,
    added_while_shopping: false, carried: false, marked_by_name: null, marked_at: null, created_at: '2026-12-09T05:00:00.123456+00:00',
    secret_column: 'x', ...extra,
});
const item = {
    id: ITEM, roundId: ROUND, name: 'Шампунь', qty: '2 шт', note: null, urgency: 'out', status: 'pending',
    createdByName: 'Айбек', createdByFormer: false, createdByKind: 'staff', isOwn: true, requestersCount: 2,
    addedWhileShopping: false, carried: false, markedByName: null, markedAt: null, createdAt: '2026-12-09T05:00:00.123Z',
};
const roundRow = {
    id: ROUND, branch_id: BRANCH, status: 'open', planned_date: '2026-12-12', note: 'Глобус', started_at: null,
    finished_at: null, total_amount: null, suggested_next_date: '2026-12-16',
};
const round = {
    id: ROUND, branchId: BRANCH, status: 'open', plannedDate: '2026-12-12', note: 'Глобус', startedAt: null,
    finishedAt: null, totalAmount: null, suggestedNextDate: '2026-12-16',
};
const historyRow = {
    ...roundRow, status: 'done', finished_at: '2026-12-09T08:00:00+00:00', total_amount: 1520.5, suggested_next_date: null,
    finished_by_name: 'Владелец', bought_count: 3, carried_count: 1, removed_count: 0,
};
const historyRound = {
    ...round, status: 'done', finishedAt: '2026-12-09T08:00:00.000Z', totalAmount: 1520.5, suggestedNextDate: null,
    finishedByName: 'Владелец', boughtCount: 3, carriedCount: 1, removedCount: 0,
};
const settingsRow = { staff_can_add: true, notify_out: false, notify_reminders: true };

function okResult(name: string): unknown {
    switch (name) {
        case 'supply_board': return {
            ok: true, branches: [{ id: BRANCH, name: 'Центр', is_active: true }], branch_id: BRANCH, round: roundRow,
            items: [itemRow(), itemRow({ id: OP, status: 'removed', is_own: false })], settings: settingsRow,
            can_manage: true, can_add: true, today: '2026-12-09', time_zone: 'Asia/Bishkek',
        };
        case 'supply_add_item':
        case 'supply_also_need':
        case 'supply_edit_item': return { ok: true, item: itemRow() };
        case 'supply_set_status': return { ok: true, item: itemRow({ status: 'removed' }), replayed: false };
        case 'supply_update_round':
        case 'supply_start':
        case 'supply_stop': return { ok: true, round: roundRow };
        case 'supply_finish': return { ok: true, repeat: false, finished_round: historyRow, round: { ...roundRow, id: OP }, carried: 1 };
        case 'supply_history': return { ok: true, rounds: [historyRow], has_more: true };
        case 'supply_round_detail': return { ok: true, round: historyRow, items: [itemRow({ status: 'bought' })] };
        case 'supply_suggest': return { ok: true, names: ['Шампунь', 'Шапочки'] };
        case 'update_supply_settings': return { ok: true, settings: settingsRow };
        default: return null;
    }
}

const params = (values: Record<string, string>) => ({ params: Promise.resolve(values) });
const send = (method: string, url: string, body?: unknown) => new Request(`http://localhost${url}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const get = (url: string) => new Request(`http://localhost${url}`);

type Route = { name: string; call: () => Promise<Response>; staff: boolean; write: boolean };
const ROUTES: Route[] = [
    { name: 'GET /api/dashboard/supplies', call: () => managerBoardRoute.GET(get('/api/dashboard/supplies')), staff: false, write: false },
    { name: 'PUT /api/dashboard/supplies/settings', call: () => settingsRoute.PUT(send('PUT', '/api/dashboard/supplies/settings', { notifyOut: false })), staff: false, write: true },
    { name: 'PATCH /api/dashboard/supplies/round', call: () => roundRoute.PATCH(send('PATCH', '/api/dashboard/supplies/round', { branchId: BRANCH, plannedDate: '2026-12-12' })), staff: false, write: true },
    { name: 'POST /api/dashboard/supplies/round/start', call: () => startRoute.POST(send('POST', '/api/dashboard/supplies/round/start', { branchId: BRANCH, roundId: ROUND })), staff: false, write: true },
    { name: 'POST /api/dashboard/supplies/round/stop', call: () => stopRoute.POST(send('POST', '/api/dashboard/supplies/round/stop', { branchId: BRANCH, roundId: ROUND })), staff: false, write: true },
    { name: 'POST /api/dashboard/supplies/round/finish', call: () => finishRoute.POST(send('POST', '/api/dashboard/supplies/round/finish', { branchId: BRANCH, roundId: ROUND })), staff: false, write: true },
    { name: 'GET /api/dashboard/supplies/history', call: () => historyRoute.GET(get(`/api/dashboard/supplies/history?branchId=${BRANCH}`)), staff: false, write: false },
    { name: 'GET /api/dashboard/supplies/history/[roundId]', call: () => historyRoundRoute.GET(get(`/api/dashboard/supplies/history/${ROUND}`), params({ roundId: ROUND })), staff: false, write: false },
    { name: 'POST /api/dashboard/supplies/items', call: () => managerItemsRoute.POST(send('POST', '/api/dashboard/supplies/items', { branchId: BRANCH, name: 'Шампунь' })), staff: false, write: true },
    { name: 'PATCH /api/dashboard/supplies/items/[id]', call: () => managerItemRoute.PATCH(send('PATCH', `/api/dashboard/supplies/items/${ITEM}`, { qty: '3' }), params({ id: ITEM })), staff: false, write: true },
    { name: 'POST /api/dashboard/supplies/items/[id]/status', call: () => managerStatusRoute.POST(send('POST', `/api/dashboard/supplies/items/${ITEM}/status`, { status: 'bought', clientOpId: OP }), params({ id: ITEM })), staff: false, write: true },
    { name: 'POST /api/dashboard/supplies/items/[id]/also', call: () => managerAlsoRoute.POST(send('POST', `/api/dashboard/supplies/items/${ITEM}/also`, {}), params({ id: ITEM })), staff: false, write: true },
    { name: 'GET /api/dashboard/supplies/suggest', call: () => managerSuggestRoute.GET(get(`/api/dashboard/supplies/suggest?branchId=${BRANCH}&q=ша`)), staff: false, write: false },
    { name: 'GET /api/staff/me/supplies', call: () => staffBoardRoute.GET(get('/api/staff/me/supplies')), staff: true, write: false },
    { name: 'POST /api/staff/me/supplies/items', call: () => staffItemsRoute.POST(send('POST', '/api/staff/me/supplies/items', { branchId: BRANCH, name: 'Шампунь' })), staff: true, write: true },
    { name: 'PATCH /api/staff/me/supplies/items/[id]', call: () => staffItemRoute.PATCH(send('PATCH', `/api/staff/me/supplies/items/${ITEM}`, { note: null }), params({ id: ITEM })), staff: true, write: true },
    { name: 'POST /api/staff/me/supplies/items/[id]/status', call: () => staffStatusRoute.POST(send('POST', `/api/staff/me/supplies/items/${ITEM}/status`, { status: 'removed', clientOpId: OP }), params({ id: ITEM })), staff: true, write: true },
    { name: 'POST /api/staff/me/supplies/items/[id]/also', call: () => staffAlsoRoute.POST(send('POST', `/api/staff/me/supplies/items/${ITEM}/also`, { urgency: 'low' }), params({ id: ITEM })), staff: true, write: true },
    { name: 'GET /api/staff/me/supplies/suggest', call: () => staffSuggestRoute.GET(get(`/api/staff/me/supplies/suggest?branchId=${BRANCH}&q=ша`)), staff: true, write: false },
];

beforeEach(() => {
    jest.clearAllMocks();
    process.env.SUPPLIES_ENABLED = 'true';
    rpc = jest.fn(async (name: string) => ({ data: okResult(name), error: null }));
    jest.mocked(getServiceClient).mockReturnValue({ rpc, from: jest.fn() } as never);
    jest.mocked(getStaffContextForRequest).mockResolvedValue({ userId: 'master-user', staffId: STAFF, bizId: BIZ, branchId: BRANCH } as never);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'manager-user', bizId: BIZ } as never);
    headers.mockResolvedValue(new Headers());
    getLocaleFromCookieServer.mockResolvedValue(null);
});

afterEach(() => {
    delete process.env.SUPPLIES_ENABLED;
});

describe('gates', () => {
    test('nineteen route handlers', () => expect(ROUTES).toHaveLength(19));

    test.each(ROUTES)('$name: 503 service_unavailable before auth while SUPPLIES_ENABLED is off', async (route) => {
        delete process.env.SUPPLIES_ENABLED;
        const response = await route.call();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ ok: false, error: 'service_unavailable', message: serverSuppliesRu['server.supplies.unavailable'] });
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(response.headers.get('Retry-After')).toBe('5');
        expect(getStaffContextForRequest).not.toHaveBeenCalled();
        expect(getBizContextForManagers).not.toHaveBeenCalled();
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each(ROUTES)('$name: 2xx, no-store, the right context, writes rate-limited', async (route) => {
        const response = await route.call();
        expect(response.status).toBeLessThan(300);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect((await response.json()).ok).toBe(true);
        expect(route.staff ? getStaffContextForRequest : getBizContextForManagers).toHaveBeenCalled();
        expect(route.staff ? getBizContextForManagers : getStaffContextForRequest).not.toHaveBeenCalled();
        const args = rpc.mock.calls[0]?.[1] ?? {};
        expect(args.p_actor).toBe(route.staff ? 'master-user' : 'manager-user');
        expect(args.p_biz).toBe(BIZ);
        if ('p_staff' in args) expect(args.p_staff).toBe(route.staff ? STAFF : null);
        if (route.write) expect(withRateLimit).toHaveBeenCalledWith(expect.any(Request), { maxRequests: 30, windowMs: 60000, perSession: true }, expect.any(Function), expect.stringMatching(/^\/api\/.*supplies/));
        else expect(withRateLimit).not.toHaveBeenCalled();
    });

    test('a rate-limit refusal also carries Cache-Control: private, no-store', async () => {
        jest.mocked(withRateLimit).mockResolvedValueOnce(NextResponse.json({ ok: false, error: 'rate_limit_exceeded' }, { status: 429 }));
        const response = await staffItemsRoute.POST(send('POST', '/api/staff/me/supplies/items', { branchId: BRANCH, name: 'Мыло' }));
        expect(response.status).toBe(429);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    });

    test('no session: 401 from the staff context, no RPC', async () => {
        jest.mocked(getStaffContextForRequest).mockRejectedValue(new BizAccessError('NOT_AUTHENTICATED'));
        const response = await staffBoardRoute.GET(get('/api/staff/me/supplies'));
        expect(response.status).toBe(401);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('not a manager: 403 from the manager context, no RPC', async () => {
        jest.mocked(getBizContextForManagers).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS'));
        const response = await finishRoute.POST(send('POST', '/api/dashboard/supplies/round/finish', { branchId: BRANCH, roundId: ROUND }));
        expect(response.status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('validation (400 validation, no auth, no RPC)', () => {
    test.each([
        ['unknown key', () => managerItemsRoute.POST(send('POST', '/api/dashboard/supplies/items', { branchId: BRANCH, name: 'Мыло', price: 1 }))],
        ['bad branch id', () => managerItemsRoute.POST(send('POST', '/api/dashboard/supplies/items', { branchId: 'x', name: 'Мыло' }))],
        ['empty name', () => staffItemsRoute.POST(send('POST', '/api/staff/me/supplies/items', { branchId: BRANCH, name: '' }))],
        ['bad urgency', () => staffItemsRoute.POST(send('POST', '/api/staff/me/supplies/items', { branchId: BRANCH, name: 'Мыло', urgency: 'urgent' }))],
        ['not JSON', () => staffItemsRoute.POST(new Request('http://localhost/api/staff/me/supplies/items', { method: 'POST', body: '{' }))],
        ['empty edit', () => managerItemRoute.PATCH(send('PATCH', `/api/dashboard/supplies/items/${ITEM}`, {}), params({ id: ITEM }))],
        ['carried is not settable', () => managerStatusRoute.POST(send('POST', `/api/dashboard/supplies/items/${ITEM}/status`, { status: 'carried', clientOpId: OP }), params({ id: ITEM }))],
        ['missing op id', () => managerStatusRoute.POST(send('POST', `/api/dashboard/supplies/items/${ITEM}/status`, { status: 'bought' }), params({ id: ITEM }))],
        ['not a calendar day', () => roundRoute.PATCH(send('PATCH', '/api/dashboard/supplies/round', { branchId: BRANCH, plannedDate: '2026-02-30' }))],
        ['nothing to change', () => roundRoute.PATCH(send('PATCH', '/api/dashboard/supplies/round', { branchId: BRANCH }))],
        ['start without round id', () => startRoute.POST(send('POST', '/api/dashboard/supplies/round/start', { branchId: BRANCH }))],
        ['negative amount', () => finishRoute.POST(send('POST', '/api/dashboard/supplies/round/finish', { branchId: BRANCH, roundId: ROUND, totalAmount: -1 }))],
        ['empty settings', () => settingsRoute.PUT(send('PUT', '/api/dashboard/supplies/settings', {}))],
        ['history without branch', () => historyRoute.GET(get('/api/dashboard/supplies/history'))],
        ['history bad cursor', () => historyRoute.GET(get(`/api/dashboard/supplies/history?branchId=${BRANCH}&before=yesterday`))],
        ['board repeated key', () => managerBoardRoute.GET(get(`/api/dashboard/supplies?branchId=${BRANCH}&branchId=${BRANCH}`))],
    ])('%s', async (_name, call) => {
        const response = await call();
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ ok: false, error: 'validation', message: serverSuppliesRu['server.supplies.invalid'] });
        expect(rpc).not.toHaveBeenCalled();
        expect(getBizContextForManagers).not.toHaveBeenCalled();
        expect(getStaffContextForRequest).not.toHaveBeenCalled();
    });

    test('a route id that is not a UUID is 404 not_found', async () => {
        const response = await managerItemRoute.PATCH(send('PATCH', '/api/dashboard/supplies/items/x', { qty: '1' }), params({ id: 'x' }));
        expect(response.status).toBe(404);
        expect((await response.json()).error).toBe('not_found');
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('arguments and shapes', () => {
    test('the manager board: default branch, camelCase, every field and nothing else', async () => {
        const body = await (await managerBoardRoute.GET(get('/api/dashboard/supplies'))).json();
        expect(rpc).toHaveBeenCalledWith('supply_board', { p_actor: 'manager-user', p_biz: BIZ, p_branch: null, p_staff: null });
        expect(body.data).toEqual({
            branches: [{ id: BRANCH, name: 'Центр', isActive: true }],
            branchId: BRANCH,
            board: {
                round, items: [item, { ...item, id: OP, status: 'removed', isOwn: false }],
                settings: { staffCanAdd: true, notifyOut: false, notifyReminders: true },
                canManage: true, canAdd: true, today: '2026-12-09', timeZone: 'Asia/Bishkek',
            },
        });
        expect(JSON.stringify(body)).not.toContain('secret');
    });

    test('the master board: the session card, a chosen branch, only own removed items', async () => {
        const body = await (await staffBoardRoute.GET(get(`/api/staff/me/supplies?branchId=${BRANCH.toUpperCase()}`))).json();
        expect(rpc).toHaveBeenCalledWith('supply_board', { p_actor: 'master-user', p_biz: BIZ, p_branch: BRANCH, p_staff: STAFF });
        expect(body.data.board.items).toEqual([item]);
    });

    test('a synthetic round (id null) is passed through', async () => {
        rpc.mockResolvedValueOnce({ data: { ...(okResult('supply_board') as object), round: { ...roundRow, id: null, planned_date: null } }, error: null });
        const body = await (await managerBoardRoute.GET(get('/api/dashboard/supplies'))).json();
        expect(body.data.board.round).toMatchObject({ id: null, plannedDate: null });
    });

    test('add: 201 {item}; an «out» item schedules the notifications', async () => {
        const response = await staffItemsRoute.POST(send('POST', '/api/staff/me/supplies/items', { branchId: BRANCH, name: 'Шампунь', qty: '2 шт', urgency: 'out' }));
        expect(response.status).toBe(201);
        expect(rpc).toHaveBeenCalledWith('supply_add_item', {
            p_actor: 'master-user', p_biz: BIZ, p_branch: BRANCH, p_name: 'Шампунь', p_qty: '2 шт', p_note: null, p_urgency: 'out', p_staff: STAFF,
        });
        expect(await response.json()).toEqual({ ok: true, data: { item } });
        expect(scheduleSupplyNotifications).toHaveBeenCalledTimes(1);
    });

    test('add of a «none» item does not schedule notifications', async () => {
        rpc.mockResolvedValueOnce({ data: { ok: true, item: itemRow({ urgency: 'none' }) }, error: null });
        await managerItemsRoute.POST(send('POST', '/api/dashboard/supplies/items', { branchId: BRANCH, name: 'Мыло' }));
        expect(scheduleSupplyNotifications).not.toHaveBeenCalled();
    });

    test('edit: a missing key is unchanged, null clears (set flags)', async () => {
        await staffItemRoute.PATCH(send('PATCH', `/api/staff/me/supplies/items/${ITEM}`, { note: null }), params({ id: ITEM }));
        expect(rpc).toHaveBeenCalledWith('supply_edit_item', {
            p_actor: 'master-user', p_biz: BIZ, p_item: ITEM, p_name: null, p_qty: null, p_note: null, p_urgency: null, p_staff: STAFF,
            p_set_qty: false, p_set_note: true,
        });
    });

    test('status: {item, replayed} with the client op id', async () => {
        rpc.mockResolvedValueOnce({ data: { ok: true, item: itemRow({ status: 'bought', marked_by_name: 'Владелец', marked_at: '2026-12-09T06:00:00+00:00' }), replayed: true }, error: null });
        const response = await managerStatusRoute.POST(send('POST', `/api/dashboard/supplies/items/${ITEM}/status`, { status: 'bought', clientOpId: OP.toUpperCase() }), params({ id: ITEM }));
        expect(rpc).toHaveBeenCalledWith('supply_set_status', { p_actor: 'manager-user', p_biz: BIZ, p_item: ITEM, p_status: 'bought', p_client_op: OP, p_staff: null });
        expect(await response.json()).toEqual({
            ok: true, data: { item: { ...item, status: 'bought', markedByName: 'Владелец', markedAt: '2026-12-09T06:00:00.000Z' }, replayed: true },
        });
    });

    test('round update, start, stop and finish', async () => {
        await roundRoute.PATCH(send('PATCH', '/api/dashboard/supplies/round', { branchId: BRANCH, note: null }));
        expect(rpc).toHaveBeenLastCalledWith('supply_update_round', {
            p_actor: 'manager-user', p_biz: BIZ, p_branch: BRANCH, p_planned_date: null, p_set_date: false, p_note: null, p_set_note: true, p_round: null,
        });
        await roundRoute.PATCH(send('PATCH', '/api/dashboard/supplies/round', { branchId: BRANCH, roundId: ROUND, plannedDate: '2026-12-18' }));
        expect(rpc).toHaveBeenLastCalledWith('supply_update_round', {
            p_actor: 'manager-user', p_biz: BIZ, p_branch: BRANCH, p_planned_date: '2026-12-18', p_set_date: true, p_note: null, p_set_note: false, p_round: ROUND,
        });
        rpc.mockResolvedValueOnce({ data: { ok: false, error: 'SUPPLY_ROUND_DONE' }, error: null });
        const stale = await roundRoute.PATCH(send('PATCH', '/api/dashboard/supplies/round', { branchId: BRANCH, roundId: ROUND, note: 'x' }));
        expect(stale.status).toBe(409);
        expect((await stale.json()).error).toBe('supply_round_done');
        const started = await (await startRoute.POST(send('POST', '/api/dashboard/supplies/round/start', { branchId: BRANCH, roundId: ROUND }))).json();
        expect(rpc).toHaveBeenLastCalledWith('supply_start', { p_actor: 'manager-user', p_biz: BIZ, p_branch: BRANCH, p_round: ROUND });
        expect(started.data).toEqual({ round });
        await stopRoute.POST(send('POST', '/api/dashboard/supplies/round/stop', { branchId: BRANCH, roundId: ROUND }));
        expect(rpc).toHaveBeenLastCalledWith('supply_stop', { p_actor: 'manager-user', p_biz: BIZ, p_branch: BRANCH, p_round: ROUND });
        const finished = await (await finishRoute.POST(send('POST', '/api/dashboard/supplies/round/finish', {
            branchId: BRANCH, roundId: ROUND, totalAmount: 1520.5, nextDate: '2026-12-16',
        }))).json();
        expect(rpc).toHaveBeenLastCalledWith('supply_finish', {
            p_actor: 'manager-user', p_biz: BIZ, p_branch: BRANCH, p_round: ROUND, p_total_amount: 1520.5, p_next_date: '2026-12-16',
        });
        expect(finished.data).toEqual({ finishedRound: historyRound, round: { ...round, id: OP }, carried: 1, repeat: false });
    });

    test('history with the finishedAt cursor, and one round', async () => {
        const body = await (await historyRoute.GET(get(`/api/dashboard/supplies/history?branchId=${BRANCH}&before=${encodeURIComponent('2026-12-09T08:00:00.000Z')}`))).json();
        expect(rpc).toHaveBeenCalledWith('supply_history', { p_actor: 'manager-user', p_biz: BIZ, p_branch: BRANCH, p_before: '2026-12-09T08:00:00.000Z', p_limit: 20 });
        expect(body.data).toEqual({ rounds: [historyRound], hasMore: true });
        const detail = await (await historyRoundRoute.GET(get(`/api/dashboard/supplies/history/${ROUND}`), params({ roundId: ROUND }))).json();
        expect(rpc).toHaveBeenLastCalledWith('supply_round_detail', { p_actor: 'manager-user', p_biz: BIZ, p_round: ROUND });
        expect(detail.data).toEqual({ round: historyRound, items: [{ ...item, status: 'bought' }] });
    });

    test('suggest; an empty query answers no names without SQL', async () => {
        const body = await (await staffSuggestRoute.GET(get(`/api/staff/me/supplies/suggest?branchId=${BRANCH}&q=ша`))).json();
        expect(rpc).toHaveBeenCalledWith('supply_suggest', { p_actor: 'master-user', p_biz: BIZ, p_branch: BRANCH, p_query: 'ша', p_staff: STAFF });
        expect(body.data).toEqual({ names: ['Шампунь', 'Шапочки'] });
        rpc.mockClear();
        const empty = await (await managerSuggestRoute.GET(get(`/api/dashboard/supplies/suggest?branchId=${BRANCH}&q=%20`))).json();
        expect(empty.data).toEqual({ names: [] });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('settings: a missing key is null (unchanged), the answer is {settings}', async () => {
        const body = await (await settingsRoute.PUT(send('PUT', '/api/dashboard/supplies/settings', { notifyOut: false }))).json();
        expect(rpc).toHaveBeenCalledWith('update_supply_settings', {
            p_actor: 'manager-user', p_biz: BIZ, p_staff_can_add: null, p_notify_out: false, p_notify_reminders: null,
        });
        expect(body.data).toEqual({ settings: { staffCanAdd: true, notifyOut: false, notifyReminders: true } });
    });

    test('an unexpected result shape is 500 internal, logged', async () => {
        rpc.mockResolvedValueOnce({ data: { ok: true, item: { id: ITEM } }, error: null });
        const response = await managerAlsoRoute.POST(send('POST', `/api/dashboard/supplies/items/${ITEM}/also`, {}), params({ id: ITEM }));
        expect(response.status).toBe(500);
        expect(logError).toHaveBeenCalledWith('DashboardSupplyAlso', 'Supplies command returned an unexpected result', expect.any(Object));
    });

    test('a client that throws is 503 supply_busy', async () => {
        rpc.mockRejectedValueOnce(new Error('fetch failed'));
        const response = await managerBoardRoute.GET(get('/api/dashboard/supplies'));
        expect(response.status).toBe(503);
        expect((await response.json()).error).toBe('supply_busy');
    });
});

describe('the error table (CONTRACT §3)', () => {
    const REFUSALS = [
        { code: 'SUPPLY_DUPLICATE', payload: { item: itemRow({ is_own: false }) }, status: 409, error: 'supply_duplicate', key: 'server.supplies.duplicate', details: { item: { ...item, isOwn: false } } },
        { code: 'SUPPLY_LIMIT', payload: { limit: 200 }, status: 409, error: 'supply_limit', key: 'server.supplies.limit', values: { limit: '200' }, details: { limit: 200 } },
        { code: 'SUPPLY_ADD_DISABLED', payload: {}, status: 403, error: 'supply_add_disabled', key: 'server.supplies.addDisabled' },
        { code: 'SUPPLY_ROUND_DONE', payload: {}, status: 409, error: 'supply_round_done', key: 'server.supplies.roundDone' },
        { code: 'SUPPLY_BRANCH_INACTIVE', payload: {}, status: 409, error: 'supply_branch_inactive', key: 'server.supplies.branchInactive' },
        { code: 'SUPPLY_NOT_PENDING', payload: {}, status: 409, error: 'supply_not_pending', key: 'server.supplies.notPending' },
        { code: 'SUPPLY_DATE_PAST', payload: {}, status: 400, error: 'supply_date_past', key: 'server.supplies.datePast' },
        { code: 'SUPPLY_EMPTY', payload: {}, status: 409, error: 'supply_empty', key: 'server.supplies.empty' },
        { code: 'SUPPLY_NOT_SHOPPING', payload: {}, status: 409, error: 'supply_not_shopping', key: 'server.supplies.notShopping' },
    ] as const;
    const DICTIONARIES = { ru: serverSuppliesRu, ky: serverSuppliesKy, en: serverSuppliesEn } as const;
    const fill = (template: string, values: Record<string, string> = {}) =>
        template.replace(/\{([a-zA-Z]+)\}/g, (whole, name: string) => values[name] ?? whole);

    describe.each(['ru', 'ky', 'en'] as const)('in %s', (locale) => {
        beforeEach(() => headers.mockResolvedValue(new Headers(locale === 'ru' ? {} : { 'x-kezek-locale': locale })));

        test.each(REFUSALS)('$code → $status $error', async (row) => {
            rpc.mockResolvedValue({ data: { ok: false, error: row.code, ...row.payload }, error: null });
            const response = await staffItemsRoute.POST(send('POST', '/api/staff/me/supplies/items', { branchId: BRANCH, name: 'Шампунь' }));
            expect(response.status).toBe(row.status);
            const values = 'values' in row ? row.values : undefined;
            const expected: Record<string, unknown> = { ok: false, error: row.error, message: fill(DICTIONARIES[locale][row.key], values) };
            if ('details' in row) expected.details = row.details;
            expect(await response.json()).toEqual(expected);
            expect(response.headers.get('Cache-Control')).toBe('private, no-store');
            expect(scheduleSupplyNotifications).not.toHaveBeenCalled();
        });

        test.each([
            ['SUPPLY_INVALID', '22023', 400, 'validation', 'server.supplies.invalid'],
            ['SUPPLY_FORBIDDEN', '42501', 403, 'forbidden', 'server.supplies.forbidden'],
            ['SUPPLY_NOT_FOUND', 'P0002', 404, 'not_found', 'server.supplies.notFound'],
            ['canceling statement due to lock timeout', '55P03', 503, 'supply_busy', 'server.supplies.busy'],
            ['SUPPLY_BUSY', '40001', 503, 'supply_busy', 'server.supplies.busy'],
            ['SUPPLY_BUSY', 'PT409', 503, 'supply_busy', 'server.supplies.busy'],
        ] as const)('raised %s (%s) → %i %s', async (message, code, status, error, key) => {
            rpc.mockResolvedValue({ data: null, error: { message, code } });
            const response = await finishRoute.POST(send('POST', '/api/dashboard/supplies/round/finish', { branchId: BRANCH, roundId: ROUND }));
            expect(response.status).toBe(status);
            expect(await response.json()).toEqual({ ok: false, error, message: DICTIONARIES[locale][key] });
            expect(response.headers.get('Retry-After')).toBe(status === 503 ? '5' : null);
        });

        test.each(['PGRST202', '42883', '42P01'])('the migration is not applied yet (%s) → 503 service_unavailable, not logged', async (code) => {
            rpc.mockResolvedValue({ data: null, error: { message: 'function public.supply_board does not exist: secret', code } });
            const response = await staffBoardRoute.GET(get('/api/staff/me/supplies'));
            expect(response.status).toBe(503);
            const body = await response.json();
            expect(body).toEqual({ ok: false, error: 'service_unavailable', message: DICTIONARIES[locale]['server.supplies.unavailable'] });
            expect(response.headers.get('Retry-After')).toBe('5');
            expect(logError).not.toHaveBeenCalled();
        });

        test('anything else → 500 internal, logged without data', async () => {
            rpc.mockResolvedValue({ data: null, error: { message: 'internal failure: secret', code: 'XX000' } });
            const response = await staffBoardRoute.GET(get('/api/staff/me/supplies'));
            expect(response.status).toBe(500);
            const body = await response.json();
            expect(body).toEqual({ ok: false, error: 'internal', message: DICTIONARIES[locale]['server.supplies.failed'] });
            expect(JSON.stringify(body)).not.toContain('secret');
            expect(JSON.stringify(jest.mocked(logError).mock.calls)).not.toContain('secret');
        });

        test('an unknown refusal → 500 internal', async () => {
            rpc.mockResolvedValue({ data: { ok: false, error: 'SUPPLY_SOMETHING' }, error: null });
            const response = await staffBoardRoute.GET(get('/api/staff/me/supplies'));
            expect(response.status).toBe(500);
        });
    });
});

describe('the owner switched «Закупки» off (docs/BUSINESS_SECTIONS.md)', () => {
    beforeEach(() => {
        const from = jest.fn(() => ({ select: () => ({ eq: async () => ({ data: [{ section: 'supplies', is_on: false }], error: null }) }) }));
        jest.mocked(getServiceClient).mockReturnValue({ rpc, from } as never);
    });
    // Marks, stop and finish still work: an app that was offline in the shop must not lose its marks.
    const ALLOWED = /\/status$|\/round\/(stop|finish)$/;

    test.each(ROUTES.filter((route) => route.write && !ALLOWED.test(route.name)))('$name: 409 section_off, nothing is written', async (route) => {
        const response = await route.call();
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({
            ok: false, error: 'section_off', details: { section: 'supplies' },
            message: 'Раздел «Закупки» выключен. Владелец может включить его в «Настройки → Разделы».',
        });
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each(ROUTES.filter((route) => !route.write || ALLOWED.test(route.name)))('$name still answers', async (route) => {
        expect((await route.call()).status).toBeLessThan(300);
    });
});
