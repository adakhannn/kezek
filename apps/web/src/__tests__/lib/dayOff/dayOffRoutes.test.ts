/**
 * Staff day-off picks, HTTP (day-off CONTRACT §4): the eleven route handlers through their route modules —
 * gates (503 before auth, 403 day_off_disabled), auth, the RPC code → HTTP/error/message/details table in
 * ru/ky/en, the single retry on DAY_OFF_STALE, camelCase shapes and Cache-Control: private, no-store.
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

import { NextResponse } from 'next/server';

import { serverDayOffEn } from '@/app/_components/i18n/dictionaries/serverDayOff.en';
import { serverDayOffKy } from '@/app/_components/i18n/dictionaries/serverDayOff.ky';
import { serverDayOffRu } from '@/app/_components/i18n/dictionaries/serverDayOff.ru';
import * as keepRoute from '@/app/api/dashboard/days-off/[id]/keep/route';
import * as releaseRoute from '@/app/api/dashboard/days-off/[id]/cancel/route';
import * as logRoute from '@/app/api/dashboard/days-off/log/route';
import * as profileRoute from '@/app/api/dashboard/days-off/profile/route';
import * as teamRoute from '@/app/api/dashboard/days-off/route';
import * as settingsRoute from '@/app/api/dashboard/days-off/settings/route';
import * as cancelRoute from '@/app/api/staff/me/days-off/[id]/cancel/route';
import * as staffRoute from '@/app/api/staff/me/days-off/route';
import { BizAccessError } from '@/lib/authDiagnostics';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { scheduleDayOffNotifications } from '@/lib/notifications/dayOffNotificationOutbox';
import { withRateLimit } from '@/lib/rateLimit';
import { getServiceClient } from '@/lib/supabaseService';

const { headers } = jest.requireMock('next/headers');
const { getLocaleFromCookieServer } = jest.requireMock('@/lib/cookies');

const BIZ = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const CLAIM = '44444444-4444-4444-8444-444444444444';
const BRANCH = '55555555-5555-4555-8555-555555555555';

type Rpc = jest.Mock<Promise<{ data: unknown; error: { message: string; code?: string } | null }>, [string, Record<string, unknown>]>;

let settingsRow: Record<string, unknown> | null;
let rpc: Rpc;
let from: jest.Mock;

function fakeAdmin() {
    from = jest.fn((table: string) => {
        const chain = {
            select: jest.fn(() => chain),
            eq: jest.fn(() => chain),
            maybeSingle: jest.fn(async () => {
                if (table === 'day_off_settings') return { data: settingsRow, error: null };
                if (table === 'businesses') return { data: { tz: 'Asia/Bishkek' }, error: null };
                return { data: null, error: null };
            }),
        };
        return chain;
    });
    return { from, rpc };
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (url: string, body?: unknown) => new Request(`http://localhost${url}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const put = (url: string, body: unknown) => new Request(`http://localhost${url}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const get = (url: string) => new Request(`http://localhost${url}`);

/** Every route handler of the feature with a request that passes validation. */
const ROUTES: Array<{ name: string; call: () => Promise<Response>; staff: boolean; write: boolean; gated: boolean }> = [
    { name: 'GET /api/staff/me/days-off', call: () => staffRoute.GET(get('/api/staff/me/days-off')), staff: true, write: false, gated: true },
    { name: 'POST /api/staff/me/days-off', call: () => staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' })), staff: true, write: true, gated: true },
    { name: 'POST /api/staff/me/days-off/[id]/cancel', call: () => cancelRoute.POST(post(`/api/staff/me/days-off/${CLAIM}/cancel`, {}), params(CLAIM)), staff: true, write: true, gated: true },
    { name: 'GET /api/dashboard/days-off', call: () => teamRoute.GET(get('/api/dashboard/days-off')), staff: false, write: false, gated: false },
    { name: 'POST /api/dashboard/days-off', call: () => teamRoute.POST(post('/api/dashboard/days-off', { staffId: STAFF, date: '2026-12-18' })), staff: false, write: true, gated: true },
    { name: 'POST /api/dashboard/days-off/[id]/cancel', call: () => releaseRoute.POST(post(`/api/dashboard/days-off/${CLAIM}/cancel`, {}), params(CLAIM)), staff: false, write: true, gated: true },
    { name: 'POST /api/dashboard/days-off/[id]/keep', call: () => keepRoute.POST(post(`/api/dashboard/days-off/${CLAIM}/keep`, {}), params(CLAIM)), staff: false, write: true, gated: true },
    { name: 'GET /api/dashboard/days-off/log', call: () => logRoute.GET(get('/api/dashboard/days-off/log?weekStart=2026-12-14')), staff: false, write: false, gated: false },
    { name: 'GET /api/dashboard/days-off/settings', call: () => settingsRoute.GET(get('/api/dashboard/days-off/settings')), staff: false, write: false, gated: false },
    { name: 'PUT /api/dashboard/days-off/settings', call: () => settingsRoute.PUT(put('/api/dashboard/days-off/settings', { enabled: true })), staff: false, write: true, gated: false },
    { name: 'PUT /api/dashboard/days-off/profile', call: () => profileRoute.PUT(put('/api/dashboard/days-off/profile', { staffIds: [STAFF], mode: 'pick' })), staff: false, write: true, gated: true },
];

const windowRow = {
    now: '2026-12-09T05:00:00+00:00', time_zone: 'Asia/Bishkek', today: '2026-12-09', current_week_start: '2026-12-07',
    next_week_start: '2026-12-14', opens_at: '2026-12-07T04:00:00+00:00', is_open: true, freezes_at: '2026-12-13T18:00:00+00:00',
};
const occupantRow = { staff_id: OTHER, name: 'Айбек', kind: 'picked', branch_id: BRANCH, branch_name: 'Центр', forced: false };
const occupant = { staffId: OTHER, name: 'Айбек', kind: 'picked', branchId: BRANCH, branchName: 'Центр', forced: false };

function cellRow(date: string, weekday: number, state = 'free') {
    return { date, iso_weekday: weekday, state, occupants: [], mine: null, bookings_count: 0, can_pick: state === 'free', can_cancel: false };
}

/** A generic success answer per RPC (snake_case, as SQL returns it). */
function okResult(name: string): unknown {
    switch (name) {
        case 'day_off_board': return {
            enabled: true, mode: 'pick', quota_per_week: 1, window: windowRow,
            weeks: ['2026-12-07', '2026-12-14'].map((week) => ({
                week_start: week, editable: week === '2026-12-14', used: 0, group: null,
                days: [1, 2, 3, 4, 5, 6, 7].map((d) => cellRow(`2026-12-${String(Number(week.slice(8)) + d - 1).padStart(2, '0')}`, d)),
            })),
        };
        case 'day_off_team_board': return {
            enabled: true, settings: { enabled: true, opens_at: '10:00', default_mode: 'pick', default_quota: 1 }, window: windowRow,
            week_start: '2026-12-14', frozen: false, groups: [], conflicts: [], staff: [],
        };
        case 'claim_day_off': return { ok: true, claim_id: CLAIM, day: '2026-12-18', repeat: false, forced: false, frozen: false, group_branch_ids: [BRANCH] };
        case 'cancel_day_off':
        case 'release_day_off': return { ok: true, claim_id: CLAIM, day: '2026-12-18' };
        case 'keep_day_off_over_rule': return { ok: true, claim_id: CLAIM };
        case 'day_off_log_page': return { items: [], next_before: null };
        case 'update_day_off_settings': return { enabled: true, opens_at: '10:00', default_mode: 'fixed', default_quota: 1 };
        case 'set_day_off_profile': return { ok: true, updated: 1 };
        default: return null;
    }
}

beforeEach(() => {
    jest.clearAllMocks();
    process.env.SCHEDULE_V2_ENABLED = 'true';
    process.env.DAY_OFF_PICKS_ENABLED = 'true';
    settingsRow = { enabled: true, opens_at: '10:00:00', default_mode: 'pick', default_quota: 2 };
    rpc = jest.fn(async (name: string) => ({ data: okResult(name), error: null }));
    jest.mocked(getServiceClient).mockReturnValue(fakeAdmin() as never);
    jest.mocked(getStaffContextForRequest).mockResolvedValue({ userId: 'master-user', staffId: STAFF, bizId: BIZ, branchId: BRANCH } as never);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ userId: 'manager-user', bizId: BIZ } as never);
    headers.mockResolvedValue(new Headers());
    getLocaleFromCookieServer.mockResolvedValue(null);
});

afterEach(() => {
    jest.useRealTimers();
    delete process.env.DAY_OFF_PICKS_ENABLED;
    delete process.env.SCHEDULE_V2_ENABLED;
});

describe('gates', () => {
    test.each(ROUTES)('$name: 503 service_unavailable before auth while DAY_OFF_PICKS_ENABLED is off', async (route) => {
        delete process.env.DAY_OFF_PICKS_ENABLED;
        const response = await route.call();
        expect(response.status).toBe(503);
        expect(await response.json()).toEqual({ ok: false, error: 'service_unavailable', message: serverDayOffRu['server.dayOff.unavailable'] });
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(getStaffContextForRequest).not.toHaveBeenCalled();
        expect(getBizContextForManagers).not.toHaveBeenCalled();
        expect(rpc).not.toHaveBeenCalled();
    });

    test('the explicit schedule model off is the same 503', async () => {
        delete process.env.SCHEDULE_V2_ENABLED;
        const response = await staffRoute.GET(get('/api/staff/me/days-off'));
        expect(response.status).toBe(503);
        expect(getStaffContextForRequest).not.toHaveBeenCalled();
    });

    test.each(ROUTES.filter((route) => route.gated))('$name: 403 day_off_disabled when the business setting is off', async (route) => {
        settingsRow = { enabled: false, opens_at: '10:00:00', default_mode: 'fixed', default_quota: 1 };
        const response = await route.call();
        expect(response.status).toBe(403);
        expect(await response.json()).toEqual({ ok: false, error: 'day_off_disabled', message: serverDayOffRu['server.dayOff.disabled'] });
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a business that never saved settings is disabled too', async () => {
        settingsRow = null;
        expect((await staffRoute.GET(get('/api/staff/me/days-off'))).status).toBe(403);
    });

    test.each(ROUTES.filter((route) => !route.gated))('$name: stays available while the setting is off', async (route) => {
        settingsRow = { enabled: false, opens_at: '10:00:00', default_mode: 'fixed', default_quota: 1 };
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-12-09T05:00:00Z'));
        const response = await route.call();
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    });

    test.each(ROUTES)('$name: writes go through the normal rate limit, reads do not', async (route) => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-12-09T05:00:00Z'));
        await route.call();
        if (route.write) expect(withRateLimit).toHaveBeenCalledWith(expect.any(Request), { maxRequests: 30, windowMs: 60000, perSession: true }, expect.any(Function), expect.stringMatching(/^\/api\//));
        else expect(withRateLimit).not.toHaveBeenCalled();
    });

    test('a rate-limit refusal also carries Cache-Control: private, no-store', async () => {
        jest.mocked(withRateLimit).mockResolvedValueOnce(NextResponse.json({ ok: false, error: 'rate_limit_exceeded' }, { status: 429 }));
        const response = await staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' }));
        expect(response.status).toBe(429);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    });

    test('no session: 401 from the staff context, no RPC', async () => {
        jest.mocked(getStaffContextForRequest).mockRejectedValue(new BizAccessError('NOT_AUTHENTICATED'));
        const response = await staffRoute.GET(get('/api/staff/me/days-off'));
        expect(response.status).toBe(401);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('not a manager: 403 from the manager context, no RPC', async () => {
        jest.mocked(getBizContextForManagers).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS'));
        const response = await teamRoute.POST(post('/api/dashboard/days-off', { staffId: STAFF, date: '2026-12-18' }));
        expect(response.status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('master routes', () => {
    test('the board is read for the session card and mapped to camelCase', async () => {
        const response = await staffRoute.GET(get('/api/staff/me/days-off'));
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('day_off_board', { p_actor: 'master-user', p_biz: BIZ, p_staff: STAFF });
        const body = await response.json();
        expect(body.data.window).toEqual({
            now: windowRow.now, timeZone: 'Asia/Bishkek', today: '2026-12-09', currentWeekStart: '2026-12-07', nextWeekStart: '2026-12-14',
            opensAt: windowRow.opens_at, isOpen: true, freezesAt: windowRow.freezes_at,
        });
        expect(body.data).toMatchObject({ enabled: true, mode: 'pick', quotaPerWeek: 1 });
        expect(body.data.weeks).toHaveLength(2);
        expect(body.data.weeks[1]).toMatchObject({ weekStart: '2026-12-14', editable: true, used: 0, group: null });
        expect(body.data.weeks[1].days[0]).toEqual({
            date: '2026-12-14', isoWeekday: 1, state: 'free', occupants: [], mine: null, bookingsCount: 0, canPick: true, canCancel: false,
        });
        expect(JSON.stringify(body)).not.toMatch(/_[a-z]+"\s*:/);
    });

    test('a cell with a claim, a group and occupants keeps every field, nothing else', async () => {
        const board = okResult('day_off_board') as { weeks: Array<Record<string, unknown> & { days: Array<Record<string, unknown>> }> };
        board.weeks[1].group = { key: BRANCH, branches: [{ id: BRANCH, name: 'Центр' }], via: [{ staff_id: OTHER, name: 'Айбек' }] };
        board.weeks[1].days[3] = {
            ...cellRow('2026-12-17', 4, 'mine'), mine: { claim_id: CLAIM, source: 'manager', forced: true }, can_cancel: true,
            occupants: [occupantRow], reason: 'secret',
        };
        rpc.mockResolvedValueOnce({ data: board, error: null });
        const body = await (await staffRoute.GET(get('/api/staff/me/days-off'))).json();
        expect(body.data.weeks[1].group).toEqual({ key: BRANCH, branches: [{ id: BRANCH, name: 'Центр' }], via: [{ staffId: OTHER, name: 'Айбек' }] });
        expect(body.data.weeks[1].days[3]).toEqual({
            date: '2026-12-17', isoWeekday: 4, state: 'mine', occupants: [occupant],
            mine: { claimId: CLAIM, source: 'manager', forced: true }, bookingsCount: 0, canPick: false, canCancel: true,
        });
        expect(JSON.stringify(body)).not.toContain('secret');
    });

    test('pick: self mode with the session actor, 201; a repeat is 200; no notification for a self pick', async () => {
        const created = await staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' }));
        expect(created.status).toBe(201);
        expect(rpc).toHaveBeenCalledWith('claim_day_off', { p_actor: 'master-user', p_biz: BIZ, p_staff: STAFF, p_day: '2026-12-18', p_mode: 'self', p_force: false });
        expect(await created.json()).toEqual({ ok: true, data: { claimId: CLAIM, date: '2026-12-18', repeat: false, forced: false, frozen: false, groupBranchIds: [BRANCH] } });
        expect(created.headers.get('Cache-Control')).toBe('private, no-store');
        rpc.mockResolvedValueOnce({ data: { ...(okResult('claim_day_off') as object), repeat: true }, error: null });
        expect((await staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' }))).status).toBe(200);
        expect(scheduleDayOffNotifications).not.toHaveBeenCalled();
    });

    test.each([
        [{}], [{ date: '18.12.2026' }], [{ date: '2026-02-30' }], [{ date: '2026-12-18', force: true }], [{ date: '2026-12-18', staffId: OTHER }],
    ])('pick: body %j is 400 validation before auth', async (body) => {
        const response = await staffRoute.POST(post('/api/staff/me/days-off', body));
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ ok: false, error: 'validation', message: serverDayOffRu['server.dayOff.invalid'] });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('pick: invalid JSON is 400', async () => {
        const request = new Request('http://localhost/api/staff/me/days-off', { method: 'POST', body: '{nope' });
        expect((await staffRoute.POST(request)).status).toBe(400);
    });

    test('cancel: the session card and the claim id; notifications after the response', async () => {
        const response = await cancelRoute.POST(post(`/api/staff/me/days-off/${CLAIM}/cancel`), params(CLAIM));
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('cancel_day_off', { p_actor: 'master-user', p_biz: BIZ, p_staff: STAFF, p_claim: CLAIM });
        expect(await response.json()).toEqual({ ok: true, data: { claimId: CLAIM, date: '2026-12-18' } });
        expect(scheduleDayOffNotifications).toHaveBeenCalledTimes(1);
    });

    test('cancel: a malformed id is 404, a non-empty body 400', async () => {
        expect((await cancelRoute.POST(post('/api/staff/me/days-off/x/cancel', {}), params('x'))).status).toBe(404);
        expect((await cancelRoute.POST(post(`/api/staff/me/days-off/${CLAIM}/cancel`, { staffId: OTHER }), params(CLAIM))).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('manager routes', () => {
    test('board: default W+1 in the business time zone; W-1 … W+1 only; Monday only', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-12-13T19:00:00Z')); // Monday 14 Dec 01:00 in Bishkek
        const response = await teamRoute.GET(get('/api/dashboard/days-off'));
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('day_off_team_board', { p_actor: 'manager-user', p_biz: BIZ, p_week_start: '2026-12-21' });
        expect((await teamRoute.GET(get('/api/dashboard/days-off?weekStart=2026-12-07'))).status).toBe(200);
        for (const week of ['2026-11-30', '2026-12-28', '2026-12-15', 'x']) {
            const refused = await teamRoute.GET(get(`/api/dashboard/days-off?weekStart=${week}`));
            expect(refused.status).toBe(400);
            expect(await refused.json()).toEqual({ ok: false, error: 'validation', message: serverDayOffRu['server.dayOff.invalidWeekStart'] });
        }
        expect((await teamRoute.GET(get('/api/dashboard/days-off?weekStart=2026-12-14&x=1'))).status).toBe(400);
    });

    test('board: groups, conflicts and masters in camelCase, claim ids on occupants', async () => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }).setSystemTime(new Date('2026-12-09T05:00:00Z'));
        const withClaim = { ...occupantRow, claim_id: CLAIM };
        rpc.mockResolvedValueOnce({ data: {
            ...(okResult('day_off_team_board') as object),
            groups: [{ key: BRANCH, branches: [{ id: BRANCH, name: 'Центр' }], via: [], staff_ids: [STAFF, OTHER],
                days: [{ date: '2026-12-14', branch_closed: false, conflict: true, occupants: [withClaim] }] }],
            conflicts: [{ date: '2026-12-14', group_key: BRANCH, occupants: [withClaim] }],
            staff: [{ staff_id: STAFF, name: 'Бека', mode: 'pick', mode_is_default: true, quota_per_week: 1, quota_is_default: false, used: 0, has_fixed_days_off: true }],
        }, error: null });
        const body = await (await teamRoute.GET(get('/api/dashboard/days-off'))).json();
        expect(body.data.settings).toEqual({ enabled: true, opensAt: '10:00', defaultMode: 'pick', defaultQuota: 1 });
        expect(body.data.groups[0]).toEqual({
            key: BRANCH, branches: [{ id: BRANCH, name: 'Центр' }], via: [], staffIds: [STAFF, OTHER],
            days: [{ date: '2026-12-14', branchClosed: false, conflict: true, occupants: [{ ...occupant, claimId: CLAIM }] }],
        });
        expect(body.data.conflicts).toEqual([{ date: '2026-12-14', groupKey: BRANCH, occupants: [{ ...occupant, claimId: CLAIM }] }]);
        expect(body.data.staff).toEqual([{ staffId: STAFF, name: 'Бека', mode: 'pick', modeIsDefault: true, quotaPerWeek: 1, quotaIsDefault: false, used: 0, hasFixedDaysOff: true }]);
        expect(body.data).toMatchObject({ weekStart: '2026-12-14', frozen: false, enabled: true });
    });

    test('assign: manager mode, force only when sent; 201; notifications', async () => {
        const response = await teamRoute.POST(post('/api/dashboard/days-off', { staffId: STAFF, date: '2026-12-18', force: true }));
        expect(response.status).toBe(201);
        expect(rpc).toHaveBeenCalledWith('claim_day_off', { p_actor: 'manager-user', p_biz: BIZ, p_staff: STAFF, p_day: '2026-12-18', p_mode: 'manager', p_force: true });
        expect(scheduleDayOffNotifications).toHaveBeenCalledTimes(1);
        await teamRoute.POST(post('/api/dashboard/days-off', { staffId: STAFF, date: '2026-12-18' }));
        expect(rpc).toHaveBeenLastCalledWith('claim_day_off', expect.objectContaining({ p_force: false }));
        expect((await teamRoute.POST(post('/api/dashboard/days-off', { staffId: 'x', date: '2026-12-18' }))).status).toBe(400);
        expect((await teamRoute.POST(post('/api/dashboard/days-off', { staffId: STAFF, date: '2026-12-18', force: 'yes' }))).status).toBe(400);
    });

    test('remove and keep: the manager commands with the claim id', async () => {
        const released = await releaseRoute.POST(post(`/api/dashboard/days-off/${CLAIM}/cancel`, {}), params(CLAIM));
        expect(released.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('release_day_off', { p_actor: 'manager-user', p_biz: BIZ, p_claim: CLAIM });
        expect(await released.json()).toEqual({ ok: true, data: { claimId: CLAIM, date: '2026-12-18' } });
        const kept = await keepRoute.POST(post(`/api/dashboard/days-off/${CLAIM}/keep`, {}), params(CLAIM));
        expect(rpc).toHaveBeenCalledWith('keep_day_off_over_rule', { p_actor: 'manager-user', p_biz: BIZ, p_claim: CLAIM });
        expect(await kept.json()).toEqual({ ok: true, data: { claimId: CLAIM } });
        expect(scheduleDayOffNotifications).toHaveBeenCalledTimes(2);
    });

    test('log: week, cursor and camelCase items', async () => {
        rpc.mockResolvedValueOnce({ data: { items: [{
            id: 41, at: '2026-12-09T05:00:00+00:00', action: 'assigned', staff_id: STAFF, staff_name: 'Бека', day: '2026-12-18',
            actor_name: 'Владелец', actor_is_manager: true, frozen: false, forced: true, details: { x: 1 },
        }], next_before: 41 }, error: null });
        const response = await logRoute.GET(get('/api/dashboard/days-off/log?weekStart=2026-12-14&before=99'));
        expect(rpc).toHaveBeenCalledWith('day_off_log_page', { p_actor: 'manager-user', p_biz: BIZ, p_week_start: '2026-12-14', p_before_id: 99, p_limit: 50 });
        expect(await response.json()).toEqual({ ok: true, data: { items: [{
            id: 41, at: '2026-12-09T05:00:00+00:00', action: 'assigned', staffId: STAFF, staffName: 'Бека', day: '2026-12-18',
            actorName: 'Владелец', actorIsManager: true, frozen: false, forced: true,
        }], nextBefore: 41 } });
        expect((await logRoute.GET(get('/api/dashboard/days-off/log?weekStart=2026-12-15'))).status).toBe(400);
        expect((await logRoute.GET(get('/api/dashboard/days-off/log?weekStart=2026-12-14&before=0'))).status).toBe(400);
    });

    test('settings: read with defaults for a business that never saved them; update maps null to unchanged', async () => {
        const saved = await settingsRoute.GET(get('/api/dashboard/days-off/settings'));
        expect(await saved.json()).toEqual({ ok: true, data: { enabled: true, opensAt: '10:00', defaultMode: 'pick', defaultQuota: 2 } });
        settingsRow = null;
        const fresh = await settingsRoute.GET(get('/api/dashboard/days-off/settings'));
        expect(await fresh.json()).toEqual({ ok: true, data: { enabled: false, opensAt: '10:00', defaultMode: 'fixed', defaultQuota: 1 } });
        const updated = await settingsRoute.PUT(put('/api/dashboard/days-off/settings', { defaultQuota: 2 }));
        expect(rpc).toHaveBeenCalledWith('update_day_off_settings', { p_actor: 'manager-user', p_biz: BIZ, p_enabled: null, p_default_mode: null, p_default_quota: 2 });
        expect(await updated.json()).toEqual({ ok: true, data: { enabled: true, opensAt: '10:00', defaultMode: 'fixed', defaultQuota: 1 } });
        for (const body of [{}, { opensAt: '09:00' }, { defaultQuota: 8 }, { defaultMode: 'any' }]) {
            expect((await settingsRoute.PUT(put('/api/dashboard/days-off/settings', body))).status).toBe(400);
        }
    });

    test('profile: a missing key is unchanged, null is the business default', async () => {
        await profileRoute.PUT(put('/api/dashboard/days-off/profile', { staffIds: [STAFF, OTHER], quotaPerWeek: null }));
        expect(rpc).toHaveBeenCalledWith('set_day_off_profile', {
            p_actor: 'manager-user', p_biz: BIZ, p_staff_ids: [STAFF, OTHER], p_set_mode: false, p_mode: null, p_set_quota: true, p_quota: null,
        });
        const response = await profileRoute.PUT(put('/api/dashboard/days-off/profile', { staffIds: [STAFF], mode: 'fixed', quotaPerWeek: 0 }));
        expect(rpc).toHaveBeenLastCalledWith('set_day_off_profile', expect.objectContaining({ p_set_mode: true, p_mode: 'fixed', p_set_quota: true, p_quota: 0 }));
        expect(await response.json()).toEqual({ ok: true, data: { updated: 1 } });
        for (const body of [{ staffIds: [STAFF] }, { staffIds: [], mode: 'pick' }, { staffIds: [STAFF, STAFF], mode: 'pick' },
            { staffIds: [STAFF], quotaPerWeek: 8 }, { staffIds: [STAFF], mode: 'other' }]) {
            const refused = await profileRoute.PUT(put('/api/dashboard/days-off/profile', body));
            expect(refused.status).toBe(400);
            expect((await refused.json()).message).toBe(serverDayOffRu['server.dayOff.invalidProfile']);
        }
    });
});

describe('RPC code → HTTP (CONTRACT §4 mapping table)', () => {
    type Row = {
        code: string; payload?: Record<string, unknown>; status: number; error: string;
        key: keyof typeof serverDayOffRu; values?: Record<string, string>; details?: unknown;
    };
    const REFUSALS: Row[] = [
        { code: 'DAY_OFF_DISABLED', status: 403, error: 'day_off_disabled', key: 'server.dayOff.disabled' },
        { code: 'DAY_OFF_NOT_FOUND', status: 404, error: 'not_found', key: 'server.dayOff.notFound' },
        { code: 'DAY_OFF_MODE_FIXED', payload: { mode: 'fixed', quota: 1 }, status: 403, error: 'day_off_mode_fixed', key: 'server.dayOff.modeFixed', details: { mode: 'fixed', quota: 1 } },
        { code: 'DAY_OFF_PAST', status: 409, error: 'day_off_past', key: 'server.dayOff.past' },
        { code: 'DAY_OFF_FROZEN', payload: { freezes_at: '2026-12-06T18:00:00+00:00' }, status: 409, error: 'day_off_frozen', key: 'server.dayOff.frozen', details: { freezesAt: '2026-12-06T18:00:00+00:00' } },
        { code: 'DAY_OFF_NOT_OPEN', payload: { opens_at: '2026-12-14T04:00:00+00:00' }, status: 409, error: 'day_off_not_open', key: 'server.dayOff.notOpen',
            values: { date: '14.12.2026', time: '10:00' }, details: { opensAt: '2026-12-14T04:00:00+00:00' } },
        { code: 'DAY_OFF_NOT_WORKING_DAY', payload: { source: 'absence' }, status: 409, error: 'day_off_not_working_day', key: 'server.dayOff.notWorkingDay', details: { source: 'absence' } },
        { code: 'DAY_OFF_QUOTA', payload: { quota: 1, used: 1, week_start: '2026-12-14' }, status: 409, error: 'day_off_quota', key: 'server.dayOff.quota.one',
            values: { quota: '1' }, details: { quota: 1, used: 1, weekStart: '2026-12-14' } },
        { code: 'DAY_OFF_QUOTA', payload: { quota: 2, used: 2, week_start: '2026-12-14' }, status: 409, error: 'day_off_quota', key: 'server.dayOff.quota.few',
            values: { quota: '2' }, details: { quota: 2, used: 2, weekStart: '2026-12-14' } },
        { code: 'DAY_OFF_QUOTA', payload: { quota: 5, used: 5, week_start: '2026-12-14' }, status: 409, error: 'day_off_quota', key: 'server.dayOff.quota.many',
            values: { quota: '5' }, details: { quota: 5, used: 5, weekStart: '2026-12-14' } },
        { code: 'DAY_OFF_TAKEN', payload: { occupants: [occupantRow] }, status: 409, error: 'day_off_taken', key: 'server.dayOff.taken',
            values: { name: 'Айбек' }, details: { occupants: [occupant] } },
        { code: 'DAY_OFF_HAS_BOOKINGS', payload: { bookings: [{ id: 'b1', start_at: 's', end_at: 'e', service_name: 'Стрижка', client_name: null }] },
            status: 409, error: 'day_off_has_bookings', key: 'server.dayOff.hasBookings',
            details: { bookings: [{ id: 'b1', startAt: 's', endAt: 'e', serviceName: 'Стрижка', clientName: null }] } },
        { code: 'DAY_OFF_OVERLAP', payload: { days: ['2026-12-18', '2026-12-19'] }, status: 409, error: 'day_off_overlap', key: 'server.dayOff.overlap',
            values: { dates: '18.12.2026, 19.12.2026' }, details: { days: ['2026-12-18', '2026-12-19'] } },
        { code: 'DAY_OFF_OCCUPIED', payload: { days: [{ date: '2026-12-18', occupants: [occupantRow] }] }, status: 409, error: 'day_off_occupied',
            key: 'server.dayOff.occupied', details: { days: [{ date: '2026-12-18', occupants: [occupant] }] } },
    ];
    const DICTIONARIES = { ru: serverDayOffRu, ky: serverDayOffKy, en: serverDayOffEn } as const;
    const fill = (template: string, values: Record<string, string> = {}) =>
        template.replace(/\{([a-zA-Z]+)\}/g, (whole, name: string) => values[name] ?? whole);

    describe.each(['ru', 'ky', 'en'] as const)('in %s', (locale) => {
        beforeEach(() => headers.mockResolvedValue(new Headers(locale === 'ru' ? {} : { 'x-kezek-locale': locale })));

        test.each(REFUSALS)('$code ($key) → $status $error', async (row) => {
            rpc.mockResolvedValue({ data: { ok: false, error: row.code, ...row.payload }, error: null });
            const response = await staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' }));
            expect(response.status).toBe(row.status);
            const expected: Record<string, unknown> = { ok: false, error: row.error, message: fill(DICTIONARIES[locale][row.key], row.values) };
            if (row.details) expected.details = row.details;
            expect(await response.json()).toEqual(expected);
            expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        });

        test.each([
            ['DAY_OFF_INVALID', '22023', 400, 'validation', 'server.dayOff.invalid'],
            ['DAY_OFF_FORBIDDEN', '42501', 403, 'forbidden', 'server.dayOff.forbidden'],
            ['DAY_OFF_NOT_FOUND', 'P0002', 404, 'not_found', 'server.dayOff.notFound'],
            ['canceling statement due to lock timeout', '55P03', 503, 'day_off_busy', 'server.dayOff.busy'],
            ['could not serialize access', '40001', 503, 'day_off_busy', 'server.dayOff.busy'],
            ['SOME_CONFLICT', 'PT409', 503, 'day_off_busy', 'server.dayOff.busy'],
        ] as const)('raised %s (%s) → %i %s', async (message, code, status, error, key) => {
            rpc.mockResolvedValue({ data: null, error: { message, code } });
            const response = await teamRoute.POST(post('/api/dashboard/days-off', { staffId: STAFF, date: '2026-12-18' }));
            expect(response.status).toBe(status);
            expect(await response.json()).toEqual({ ok: false, error, message: DICTIONARIES[locale][key] });
        });

        test('stale twice → 409 day_off_stale', async () => {
            rpc.mockResolvedValue({ data: { ok: false, error: 'DAY_OFF_STALE' }, error: null });
            const response = await staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' }));
            expect(response.status).toBe(409);
            expect(await response.json()).toEqual({ ok: false, error: 'day_off_stale', message: DICTIONARIES[locale]['server.dayOff.stale'] });
        });

        test('anything else → 500 internal, logged without data', async () => {
            rpc.mockResolvedValue({ data: null, error: { message: 'relation "x" does not exist: secret', code: '42P01' } });
            const response = await staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' }));
            expect(response.status).toBe(500);
            const body = await response.json();
            expect(body).toEqual({ ok: false, error: 'internal', message: DICTIONARIES[locale]['server.dayOff.failed'] });
            expect(JSON.stringify(jest.mocked(logError).mock.calls)).not.toContain('secret');
        });
    });

    test('an unknown refusal code and a malformed success are 500', async () => {
        rpc.mockResolvedValueOnce({ data: { ok: false, error: 'DAY_OFF_SOMETHING_NEW' }, error: null });
        expect((await staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' }))).status).toBe(500);
        rpc.mockResolvedValueOnce({ data: 'nope', error: null });
        expect((await staffRoute.GET(get('/api/staff/me/days-off'))).status).toBe(500);
        rpc.mockRejectedValueOnce(new Error('socket hang up'));
        expect((await staffRoute.GET(get('/api/staff/me/days-off'))).status).toBe(503);
    });
});

describe('DAY_OFF_STALE retry', () => {
    test('the claim is sent once more and succeeds', async () => {
        rpc.mockResolvedValueOnce({ data: { ok: false, error: 'DAY_OFF_STALE' }, error: null });
        const response = await staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' }));
        expect(response.status).toBe(201);
        expect(rpc).toHaveBeenCalledTimes(2);
        expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    });

    test('exactly one retry, for the manager too', async () => {
        rpc.mockResolvedValue({ data: { ok: false, error: 'DAY_OFF_STALE' }, error: null });
        const response = await teamRoute.POST(post('/api/dashboard/days-off', { staffId: STAFF, date: '2026-12-18' }));
        expect(response.status).toBe(409);
        expect(rpc).toHaveBeenCalledTimes(2);
        expect(scheduleDayOffNotifications).not.toHaveBeenCalled();
    });

    test('another refusal after a stale one is answered as it is', async () => {
        rpc.mockResolvedValueOnce({ data: { ok: false, error: 'DAY_OFF_STALE' }, error: null })
            .mockResolvedValueOnce({ data: { ok: false, error: 'DAY_OFF_PAST' }, error: null });
        const response = await staffRoute.POST(post('/api/staff/me/days-off', { date: '2026-12-18' }));
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe('day_off_past');
        expect(rpc).toHaveBeenCalledTimes(2);
    });
});

describe('PUT settings names the business on screen (X-Kezek-Biz-Id)', () => {
    const save = (biz?: string) => settingsRoute.PUT(new Request('http://localhost/api/dashboard/days-off/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', ...(biz ? { 'x-kezek-biz-id': biz } : {}) }, body: JSON.stringify({ enabled: true }),
    }));

    test('another business is current: 409, nothing is written', async () => {
        const response = await save(OTHER);
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: 'business_mismatch', message: 'Открыт другой бизнес. Обновите экран и повторите.' });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('the same business, or no header: saved', async () => {
        expect((await save(BIZ)).status).toBe(200);
        expect((await save()).status).toBe(200);
        expect(rpc).toHaveBeenCalledTimes(2);
    });
});
