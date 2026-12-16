import { POST as adminSave } from '@/app/admin/api/businesses/[id]/branches/[branchId]/schedule/route';
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { getBizContextForManagers } from '@/lib/authBiz';
import { runSaveBranchScheduleHttp } from '@/lib/branchScheduleHttpService';
import { logWarn } from '@/lib/log';
import { blockingFromError, blockingFromResult } from '@/lib/scheduling/conflictBookings';
import { scheduleHttp } from '@/lib/scheduling/server';
import { staffTimeOffHttp } from '@/lib/scheduling/timeOffServer';
import { runStaffTransferHttp } from '@/lib/staffTransferHttpService';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

let mockDayOff = false;
jest.mock('@/lib/scheduling/config', () => ({ explicitSchedulingEnabled: () => true }));
jest.mock('@/lib/dayOff/dayOffConfig', () => ({ dayOffPicksEnabled: () => mockDayOff }));
jest.mock('@/lib/authBiz', () => ({
    BizAccessError: jest.requireActual('@/lib/authDiagnostics').BizAccessError,
    getBizContextForManagers: jest.fn(),
    getStaffContextForRequest: jest.fn(),
}));
jest.mock('@/lib/adminHttpAccess', () => ({ requireCurrentSuperAdmin: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logWarn: jest.fn(), logError: jest.fn() }));

const staffId = '11111111-1111-4111-8111-111111111111';
const bizId = '22222222-2222-4222-8222-222222222222';
const actorId = '33333333-3333-4333-8333-333333333333';
const branchId = '44444444-4444-4444-8444-444444444444';
const target = '55555555-5555-4555-8555-555555555555';

const row = {
    id: 'b1', start_at: '2099-01-10T05:00:00+00:00', end_at: '2099-01-10T06:00:00+00:00', timezone: 'Asia/Bishkek',
    client_name: 'Айгуль', staff_name: 'Азиз', services: [{ name_ru: 'Стрижка', name_ky: null, name_en: null }],
};
const raised = { message: 'SCHEDULE_BOOKING_CONFLICT', code: 'P0001', details: '{"ids": ["b1", "b2"], "total": 23}', hint: null };
const returned = { ok: false, error: 'SCHEDULE_BOOKING_CONFLICT', total: 23, conflicts: [{ id: 'b1', start_at: row.start_at, end_at: row.end_at }] };

const day = { intervals: [], breaks: [] };
const post = (body: unknown, url = 'http://localhost/api') => new Request(url, { method: 'POST', body: JSON.stringify(body) });

let rpc: jest.Mock;
let names: { data: unknown; error: unknown };
let command: { data: unknown; error: unknown };

function chain(result: unknown) {
    const query: Record<string, unknown> = { then: (done: (value: unknown) => unknown) => Promise.resolve(result).then(done) };
    for (const name of ['select', 'eq', 'is', 'order', 'limit', 'insert', 'update', 'maybeSingle', 'single']) query[name] = () => query;
    return query;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockDayOff = false;
    names = { data: [row], error: null };
    command = { data: null, error: raised };
    rpc = jest.fn(async (name: string) => (name === 'schedule_conflict_bookings' ? names : command));
    const client = {
        rpc,
        from: (table: string) => chain(table === 'staff_time_off' ? { data: null, error: raised } : { data: { id: staffId, tz: 'Asia/Bishkek' }, error: null }),
    };
    (getServiceClient as jest.Mock).mockReturnValue(client);
    (createSupabaseAdminClient as jest.Mock).mockReturnValue(client);
    (getBizContextForManagers as jest.Mock).mockResolvedValue({ bizId, userId: actorId });
    (requireCurrentSuperAdmin as jest.Mock).mockResolvedValue({ ok: true, user: { id: actorId } });
});

const changes: [string, () => Promise<Response>, { error: string; returns?: boolean }][] = [
    ['a single day', () => scheduleHttp(post({ kind: 'day', from: '2099-01-10', branchId, expectedRevision: 1, days: { day } }), staffId), { error: 'conflict', returns: true }],
    ['a regular week', () => scheduleHttp(post({ kind: 'week', from: '2099-01-10', branchId, expectedRevision: 1, days: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((k) => [k, day])) }), staffId), { error: 'conflict', returns: true }],
    ['a day back to the regular week', () => scheduleHttp(post({ action: 'reset-day', from: '2099-01-10', expectedRevision: 1 }), staffId), { error: 'conflict', returns: true }],
    ['an absence', () => staffTimeOffHttp(post({ from: '2099-01-10', to: '2099-01-11' }), staffId), { error: 'conflict' }],
    ['an absence with day-off picks on', () => { mockDayOff = true; return staffTimeOffHttp(post({ from: '2099-01-10', to: '2099-01-11' }), staffId); }, { error: 'conflict' }],
    ['branch hours', () => runSaveBranchScheduleHttp(post({ schedule: [] }), { params: Promise.resolve({ id: branchId }) }), { error: 'validation' }],
    ['a transfer', () => runStaffTransferHttp(post({ target_branch_id: target, expected_branch_id: branchId }), { params: Promise.resolve({ id: staffId }) }), { error: 'SCHEDULE_BOOKING_CONFLICT' }],
    ['branch hours by the platform admin', () => adminSave(post({ schedule: [] }, `http://localhost/admin/api/businesses/${bizId}/branches/${branchId}/schedule`)), { error: 'Новые часы конфликтуют с записями клиентов. Изменение не применено.' }],
];

describe.each(changes)('%s stopped by bookings', (_name, run, expected) => {
    beforeEach(() => { if (expected.returns) command = { data: returned, error: null }; });

    test('answers 409 with the bookings this person may open and the full count', async () => {
        const response = await run();
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ ok: false, error: expected.error, details: [row], total: 23 });
        expect(rpc).toHaveBeenCalledWith('schedule_conflict_bookings', { p_actor: actorId, p_biz: bizId, p_ids: expected.returns ? ['b1'] : ['b1', 'b2'] });
    });

    test('stays a 409 when the names cannot be read, and logs none of them', async () => {
        names = { data: null, error: { code: 'PGRST202', message: 'no function' } };
        const response = await run();
        expect(response.status).toBe(409);
        const body = await response.json();
        expect(body.total).toBe(23);
        // A week or a day keeps the times it already has: the shape old app builds draw.
        if (expected.returns) expect(body.details).toEqual([expect.objectContaining({ id: 'b1', start_at: row.start_at, client_name: null })]);
        else expect(body.details).toBeUndefined();
        expect(logWarn).toHaveBeenCalledWith('ScheduleConflicts', expect.any(String), { code: 'PGRST202' });
    });
});

test('a booking the database hides from this person is only counted', async () => {
    names = { data: [], error: null };
    const response = await runSaveBranchScheduleHttp(post({ schedule: [] }), { params: Promise.resolve({ id: branchId }) });
    const body = await response.json();
    expect(body.details).toEqual([]);
    expect(body.total).toBe(23);
});

test('a database before the migration: no DETAIL, and every conflict at once', () => {
    expect(blockingFromError({ message: 'SCHEDULE_BOOKING_CONFLICT', details: null })).toEqual({ ids: [], total: 0, known: [] });
    expect(blockingFromError({ message: 'x', details: 'Key (id)=(1) exists' })).toEqual({ ids: [], total: 0, known: [] });
    const conflicts = Array.from({ length: 25 }, (_, i) => ({ id: `b${i}`, start_at: new Date(Date.UTC(2099, 0, 25 - i)).toISOString(), end_at: null }));
    const blocking = blockingFromResult({ ok: false, conflicts });
    expect(blocking.total).toBe(25);
    expect(blocking.ids).toHaveLength(20);
    expect(blocking.ids[0]).toBe('b24');
});
