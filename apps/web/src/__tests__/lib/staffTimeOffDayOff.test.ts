/**
 * Manager absences with the day-off picks (day-off CONTRACT §4 «Changes to existing routes»): kind on every
 * item, POST through create_staff_absence (409 day_off_occupied / day_off_overlap, confirmOverRule), and R4 —
 * PATCH of a picked day off goes through release_day_off so old app builds keep working.
 */
import { BizAccessError, getBizContextForManagers } from '@/lib/authBiz';
import { scheduleDayOffNotifications } from '@/lib/notifications/dayOffNotificationOutbox';
import { staffTimeOffHttp } from '@/lib/scheduling/timeOffServer';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/scheduling/config', () => ({ explicitSchedulingEnabled: () => true }));
jest.mock('@/lib/authBiz', () => ({
    BizAccessError: jest.requireActual('@/lib/authDiagnostics').BizAccessError,
    getBizContextForManagers: jest.fn(),
}));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/notifications/dayOffNotificationOutbox', () => ({ scheduleDayOffNotifications: jest.fn() }));

const staffId = '11111111-1111-4111-8111-111111111111';
const bizId = '22222222-2222-4222-8222-222222222222';
const actorId = '33333333-3333-4333-8333-333333333333';
const timeOffId = '44444444-4444-4444-8444-444444444444';
const claimId = '55555555-5555-4555-8555-555555555555';

type Result = { data: unknown; error: unknown };

/** A query chain per table; `results[table]` is a list of answers taken in order. */
function client(results: Record<string, Result[]>, rpcResult: Result = { data: null, error: null }) {
    const chains: Record<string, Array<Record<string, jest.Mock>>> = {};
    const from = jest.fn((table: string) => {
        const answer = results[table]?.shift() ?? { data: null, error: null };
        const chain: Record<string, jest.Mock> = {};
        for (const name of ['select', 'eq', 'is', 'in', 'order', 'limit', 'insert', 'update']) chain[name] = jest.fn().mockReturnValue(chain);
        chain.maybeSingle = jest.fn().mockResolvedValue(answer);
        chain.single = jest.fn().mockResolvedValue(answer);
        (chain as unknown as { then: unknown }).then = (resolve: (value: unknown) => unknown) => Promise.resolve(answer).then(resolve);
        (chains[table] ??= []).push(chain);
        return chain;
    });
    const rpc = jest.fn().mockResolvedValue(rpcResult);
    return { from, rpc, chains };
}

const request = (method: string, body?: unknown) => new Request('http://localhost/api/staff/x/time-off', {
    method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const staffRow = { data: { id: staffId }, error: null };
const businessRow = { data: { tz: 'Asia/Bishkek' }, error: null };
const item = { id: timeOffId, date_from: '2099-01-10', date_to: '2099-01-10', reason: null, created_at: 'c', cancelled_at: null };

beforeEach(() => {
    jest.clearAllMocks();
    process.env.DAY_OFF_PICKS_ENABLED = 'true';
    jest.mocked(getBizContextForManagers).mockResolvedValue({ bizId, userId: actorId } as never);
});

afterEach(() => { delete process.env.DAY_OFF_PICKS_ENABLED; });

describe('GET', () => {
    test('with the feature on, kind is read', async () => {
        const db = client({ staff: [staffRow], businesses: [businessRow], staff_time_off: [{ data: [{ ...item, kind: 'day_off' }], error: null }] });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const body = await (await staffTimeOffHttp(request('GET'), staffId)).json();
        expect(body.data.items).toEqual([{ ...item, kind: 'day_off' }]);
        expect(db.chains.staff_time_off[0].select).toHaveBeenCalledWith('id,date_from,date_to,reason,created_at,cancelled_at,kind');
    });

    test('with the feature off, the old query and kind absence', async () => {
        delete process.env.DAY_OFF_PICKS_ENABLED;
        const db = client({ staff: [staffRow], businesses: [businessRow], staff_time_off: [{ data: [item], error: null }] });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const body = await (await staffTimeOffHttp(request('GET'), staffId)).json();
        expect(body.data.items).toEqual([{ ...item, kind: 'absence' }]);
        expect(db.chains.staff_time_off[0].select).toHaveBeenCalledWith('id,date_from,date_to,reason,created_at,cancelled_at');
    });
});

describe('GET after «Выйти раньше» (20261231340100)', () => {
    test('the cancelled original is left out and its rest is marked', async () => {
        const restId = '66666666-6666-4666-8666-666666666666';
        const original = { ...item, date_to: '2099-01-20', cancelled_at: 'then', kind: 'absence' };
        const rest = { ...item, id: restId, date_to: '2099-01-12', kind: 'absence' };
        const db = client({ staff: [staffRow], businesses: [businessRow], staff_time_off: [
            { data: [rest, original], error: null }, { data: [{ id: restId, ended_early_from: timeOffId }], error: null },
        ] });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const body = await (await staffTimeOffHttp(request('GET'), staffId)).json();
        expect(body.data.items).toEqual([{ ...rest, ended_early: true }]);
        expect(db.chains.staff_time_off[1].in).toHaveBeenCalledWith('ended_early_from', [timeOffId]);
        expect(db.chains.staff_time_off[1].eq).toHaveBeenCalledWith('biz_id', bizId);
    });

    test('a database without the column answers the list as it is', async () => {
        const cancelled = { ...item, cancelled_at: 'then', kind: 'absence' };
        const db = client({ staff: [staffRow], businesses: [businessRow], staff_time_off: [
            { data: [cancelled], error: null }, { data: null, error: { message: 'column staff_time_off.ended_early_from does not exist' } },
        ] });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        expect((await (await staffTimeOffHttp(request('GET'), staffId)).json()).data.items).toEqual([cancelled]);
    });
});

describe('PATCH endEarly («Выйти раньше», 20261231340100)', () => {
    const started = { id: timeOffId, date_from: '2000-01-01', cancelled_at: null, kind: 'absence' };
    const run = (row: Record<string, unknown>, rpcResult: Result, body: Record<string, unknown> = { id: timeOffId, endEarly: true }) => {
        const db = client({ staff: [staffRow], businesses: [businessRow], staff_time_off: [{ data: row, error: null }, { data: { ...item, cancelled_at: 'now' }, error: null }] }, rpcResult);
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        return { db, response: staffTimeOffHttp(request('PATCH', body), staffId) };
    };

    test('goes through end_staff_absence_early with the session actor and answers the rest', async () => {
        const { db, response } = run(started, { data: { ok: true, works_from: '2026-12-18', cancelled_id: timeOffId,
            remainder: { id: 'rest', date_from: '2000-01-01', date_to: '2026-12-17', reason: 'Больничный', kind: 'absence', created_at: 'c', cancelled_at: null } }, error: null });
        const answer = await response;
        expect(answer.status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith('end_staff_absence_early', { p_actor: actorId, p_biz: bizId, p_staff: staffId, p_time_off: timeOffId });
        expect((await answer.json()).data).toEqual({ id: 'rest', date_from: '2000-01-01', date_to: '2026-12-17', reason: 'Больничный', kind: 'absence',
            created_at: 'c', cancelled_at: null, ended_early: true, works_from: '2026-12-18' });
        expect(db.chains.staff_time_off.some((chain) => chain.update.mock.calls.length > 0)).toBe(false);
    });

    test('an absence that began today comes back cancelled', async () => {
        const { response } = run(started, { data: { ok: true, works_from: '2026-12-18', cancelled_id: timeOffId, remainder: null }, error: null });
        expect((await (await response).json()).data).toMatchObject({ id: timeOffId, cancelled_at: 'now', works_from: '2026-12-18' });
    });

    test('a future absence, a picked day off and a non-boolean flag are refused before the database', async () => {
        for (const [row, body] of [
            [{ ...started, date_from: '2099-01-10' }, { id: timeOffId, endEarly: true }],
            [{ ...started, kind: 'day_off' }, { id: timeOffId, endEarly: true }],
            [started, { id: timeOffId, endEarly: 'yes' }],
        ] as const) {
            const { db, response } = run(row, { data: null, error: null }, body);
            expect((await response).status).toBe(400);
            expect(db.rpc).not.toHaveBeenCalled();
        }
    });

    test.each([
        ['ABSENCE_OVER', 400], ['ABSENCE_CHANGED', 409], ['ABSENCE_NOT_FOUND', 409], ['SCHEDULE_FORBIDDEN', 403],
    ])('%s of the database answers %i', async (code, status) => {
        const { response } = run(started, { data: null, error: { message: code } });
        expect((await response).status).toBe(status);
    });

    test('ABSENCE_CHANGED with its PT409 code (20261231340200) answers 409 «уже изменено»', async () => {
        const { response } = run(started, { data: null, error: { code: 'PT409', message: 'ABSENCE_CHANGED' } });
        const answer = await response;
        expect(answer.status).toBe(409);
        expect((await answer.json()).message).toBe('Отсутствие уже изменено. Обновите страницу.');
    });

    test('a started absence without endEarly is still not cancelled whole, and the answer names «Выйти раньше»', async () => {
        const { db, response } = run(started, { data: null, error: null }, { id: timeOffId });
        const answer = await response;
        expect(answer.status).toBe(400);
        expect((await answer.json()).message).toContain('Выйти раньше');
        expect(db.rpc).not.toHaveBeenCalled();
    });
});

describe('POST', () => {
    test('goes through create_staff_absence with the session actor and confirmOverRule', async () => {
        const db = client({ staff: [staffRow], businesses: [businessRow] }, { data: {
            ok: true, id: timeOffId, date_from: '2099-01-10', date_to: '2099-01-12', reason: 'Отпуск', kind: 'absence',
            created_at: 'c', cancelled_at: null, over_rule_days: ['2099-01-11'],
        }, error: null });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const response = await staffTimeOffHttp(request('POST', { from: '2099-01-10', to: '2099-01-12', reason: ' Отпуск ', confirmOverRule: true }), staffId);
        expect(response.status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith('create_staff_absence', {
            p_actor: actorId, p_biz: bizId, p_staff: staffId, p_from: '2099-01-10', p_to: '2099-01-12', p_reason: 'Отпуск', p_confirm_over_rule: true,
        });
        expect(await response.json()).toEqual({ ok: true, data: {
            id: timeOffId, date_from: '2099-01-10', date_to: '2099-01-12', reason: 'Отпуск', kind: 'absence', created_at: 'c', cancelled_at: null,
            overRuleDays: ['2099-01-11'], openBookings: 0,
        } });
        expect(db.chains.staff_time_off).toBeUndefined();
    });

    test.each(['true', ''])('closeWithBookings closes over the bookings through create_staff_absence (DAY_OFF_PICKS_ENABLED=%j)', async (flag) => {
        process.env.DAY_OFF_PICKS_ENABLED = flag;
        const db = client({ staff: [staffRow], businesses: [businessRow] }, { data: {
            ok: true, id: timeOffId, date_from: '2099-01-10', date_to: '2099-01-12', reason: null, kind: 'absence', created_at: 'c', cancelled_at: null,
            over_rule_days: [], open_bookings: 2,
        }, error: null });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const response = await staffTimeOffHttp(request('POST', { from: '2099-01-10', to: '2099-01-12', closeWithBookings: true }), staffId);
        expect((await response.json()).data.openBookings).toBe(2);
        expect(db.rpc).toHaveBeenCalledWith('create_staff_absence', expect.objectContaining({ p_actor: actorId, p_close_with_bookings: true }));
        expect(db.chains.staff_time_off).toBeUndefined();
    });

    test('closeWithBookings of any other kind is refused, and it never reaches the database unasked', async () => {
        const db = client({ staff: [staffRow, staffRow], businesses: [businessRow, businessRow] }, { data: { ok: true }, error: null });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        expect((await staffTimeOffHttp(request('POST', { from: '2099-01-10', to: '2099-01-12', closeWithBookings: 'yes' }), staffId)).status).toBe(400);
        expect(db.rpc).not.toHaveBeenCalled();
        await staffTimeOffHttp(request('POST', { from: '2099-01-10', to: '2099-01-12', closeWithBookings: false }), staffId);
        expect(db.rpc.mock.calls[0][1]).not.toHaveProperty('p_close_with_bookings');
    });

    test('409 day_off_occupied and day_off_overlap carry camelCase days', async () => {
        const occupied = client({ staff: [staffRow], businesses: [businessRow] }, { data: {
            ok: false, error: 'DAY_OFF_OCCUPIED',
            days: [{ date: '2099-01-11', occupants: [{ staff_id: 's', name: 'Айбек', kind: 'picked', branch_id: null, branch_name: null, forced: false }] }],
        }, error: null });
        jest.mocked(getServiceClient).mockReturnValue(occupied as never);
        const response = await staffTimeOffHttp(request('POST', { from: '2099-01-10', to: '2099-01-12' }), staffId);
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: 'day_off_occupied', details: {
            days: [{ date: '2099-01-11', occupants: [{ staffId: 's', name: 'Айбек', kind: 'picked', branchId: null, branchName: null, forced: false }] }],
        } });
        expect(occupied.rpc).toHaveBeenCalledWith('create_staff_absence', expect.objectContaining({ p_confirm_over_rule: false }));

        const overlap = client({ staff: [staffRow], businesses: [businessRow] }, { data: { ok: false, error: 'DAY_OFF_OVERLAP', days: ['2099-01-11'] }, error: null });
        jest.mocked(getServiceClient).mockReturnValue(overlap as never);
        const second = await staffTimeOffHttp(request('POST', { from: '2099-01-10', to: '2099-01-12' }), staffId);
        expect(second.status).toBe(409);
        expect(await second.json()).toMatchObject({ error: 'day_off_overlap', details: { days: ['2099-01-11'] } });
    });

    test('a booking conflict keeps the old 409 conflict answer', async () => {
        const db = client({ staff: [staffRow], businesses: [businessRow] }, { data: null, error: { message: 'SCHEDULE_BOOKING_CONFLICT', code: 'P0001' } });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const response = await staffTimeOffHttp(request('POST', { from: '2099-01-10', to: '2099-01-12' }), staffId);
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe('conflict');
    });

    test('kind in the body and a non-boolean confirmOverRule are 400', async () => {
        for (const extra of [{ kind: 'day_off' }, { kind: 'absence' }, { confirmOverRule: 'yes' }]) {
            const db = client({ staff: [staffRow], businesses: [businessRow] });
            jest.mocked(getServiceClient).mockReturnValue(db as never);
            expect((await staffTimeOffHttp(request('POST', { from: '2099-01-10', to: '2099-01-12', ...extra }), staffId)).status).toBe(400);
            expect(db.rpc).not.toHaveBeenCalled();
        }
    });

    test('with the feature off, the plain insert as before, plus kind and empty overRuleDays', async () => {
        delete process.env.DAY_OFF_PICKS_ENABLED;
        const db = client({ staff: [staffRow], businesses: [businessRow], staff_time_off: [{ data: item, error: null }] });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const response = await staffTimeOffHttp(request('POST', { from: '2099-01-10', to: '2099-01-10' }), staffId);
        expect(await response.json()).toEqual({ ok: true, data: { ...item, kind: 'absence', overRuleDays: [] } });
        expect(db.rpc).not.toHaveBeenCalled();
    });
});

describe('PATCH (R4)', () => {
    test('a picked day off is released through release_day_off; the response keeps the time-off shape', async () => {
        const db = client({
            staff: [staffRow], businesses: [businessRow],
            staff_time_off: [
                { data: { id: timeOffId, date_from: '2099-01-10', cancelled_at: null, kind: 'day_off' }, error: null },
                { data: { ...item, cancelled_at: 'now', kind: 'day_off' }, error: null },
            ],
            staff_day_off_claims: [{ data: { id: claimId }, error: null }],
        }, { data: { ok: true, claim_id: claimId, day: '2099-01-10' }, error: null });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const response = await staffTimeOffHttp(request('PATCH', { id: timeOffId }), staffId);
        expect(response.status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith('release_day_off', { p_actor: actorId, p_biz: bizId, p_claim: claimId });
        expect(await response.json()).toEqual({ ok: true, data: { ...item, cancelled_at: 'now', kind: 'day_off' } });
        expect(db.chains.staff_day_off_claims[0].eq).toHaveBeenCalledWith('time_off_id', timeOffId);
        expect(db.chains.staff_day_off_claims[0].eq).toHaveBeenCalledWith('biz_id', bizId);
        // No direct update of the time-off row: the RPC cancels it.
        expect(db.chains.staff_time_off.some((chain) => chain.update.mock.calls.length > 0)).toBe(false);
        expect(scheduleDayOffNotifications).toHaveBeenCalledTimes(1);
    });

    test('a refusal of release_day_off is answered as it is', async () => {
        const db = client({
            staff: [staffRow], businesses: [businessRow],
            staff_time_off: [{ data: { id: timeOffId, date_from: '2099-01-10', cancelled_at: null, kind: 'day_off' }, error: null }],
            staff_day_off_claims: [{ data: { id: claimId }, error: null }],
        }, { data: { ok: false, error: 'DAY_OFF_PAST' }, error: null });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const response = await staffTimeOffHttp(request('PATCH', { id: timeOffId }), staffId);
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe('day_off_past');
    });

    test.each([
        ['the business turned the setting off', { data: { ok: false, error: 'DAY_OFF_DISABLED' }, error: null }, { data: { id: claimId }, error: null }],
        ['the claim is already gone', { data: null, error: null }, { data: null, error: null }],
    ])('%s: the row is cancelled directly (the sync trigger closes the claim)', async (_name, rpcResult, claim) => {
        const db = client({
            staff: [staffRow], businesses: [businessRow],
            staff_time_off: [
                { data: { id: timeOffId, date_from: '2099-01-10', cancelled_at: null, kind: 'day_off' }, error: null },
                { data: { ...item, cancelled_at: 'now', kind: 'day_off' }, error: null },
            ],
            staff_day_off_claims: [claim],
        }, rpcResult);
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const response = await staffTimeOffHttp(request('PATCH', { id: timeOffId }), staffId);
        expect(response.status).toBe(200);
        expect(db.chains.staff_time_off[1].update).toHaveBeenCalledWith(expect.objectContaining({ cancelled_by: actorId }));
        expect((await response.json()).data.kind).toBe('day_off');
    });

    test('an absence is cancelled directly as before', async () => {
        const db = client({
            staff: [staffRow], businesses: [businessRow],
            staff_time_off: [
                { data: { id: timeOffId, date_from: '2099-01-10', cancelled_at: null, kind: 'absence' }, error: null },
                { data: { ...item, cancelled_at: 'now', kind: 'absence' }, error: null },
            ],
        });
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        const response = await staffTimeOffHttp(request('PATCH', { id: timeOffId }), staffId);
        expect(response.status).toBe(200);
        expect(db.rpc).not.toHaveBeenCalled();
        expect(db.chains.staff_day_off_claims).toBeUndefined();
    });

    test('an unauthenticated PATCH never reaches the database', async () => {
        jest.mocked(getBizContextForManagers).mockRejectedValueOnce(new BizAccessError('NOT_AUTHENTICATED'));
        const db = client({});
        jest.mocked(getServiceClient).mockReturnValue(db as never);
        expect((await staffTimeOffHttp(request('PATCH', { id: timeOffId }), staffId)).status).toBe(401);
        expect(db.from).not.toHaveBeenCalled();
    });
});
