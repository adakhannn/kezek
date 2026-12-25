/**
 * Who reaches /api/administrator (docs/ADMINISTRATOR.md): role × branch × route. The database answers every command with success and
 * with everything an owner is told, so a route without its own check, or an answer that is passed on whole, fails here.
 */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn(), hasBearerAuthorization: () => false }));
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

import { POST as attendance } from '@/app/api/administrator/bookings/[id]/attendance/route';
import { POST as confirm } from '@/app/api/administrator/bookings/[id]/confirm/route';
import { POST as phone } from '@/app/api/administrator/bookings/[id]/phone/route';
import { POST as addClient } from '@/app/api/administrator/clients/route';
import { POST as queueAction } from '@/app/api/administrator/queue/[id]/[action]/route';
import { GET as queue, POST as queueAdd } from '@/app/api/administrator/queue/route';
import { POST as callNext } from '@/app/api/administrator/queue/staff/[staffId]/call-next/route';
import { strictDb, type Row } from './strictDb';

import { loadAdministratorBranches } from '@/lib/administrator/access';
import { holdsBookingBranch } from '@/lib/administrator/branchHeld';
import { readDeskBooking, readDeskDay, readDeskOptions } from '@/lib/administrator/desk';
import { maskClientPhone } from '@/lib/administrator/phoneMask';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [HERE, THERE, FOREIGN, BOOKING, ENTRY, STAFF, SERVICE] = [1, 2, 3, 4, 5, 6, 7].map(id);
const BIZ = id(8);
const OTHER_BIZ = id(9);
const PHONE = '+996555123456';
const branch = (branchId: string, bizId: string, active = true) => ({ id: branchId, name: `Филиал ${branchId[0]}`, biz_id: bizId, is_active: active, businesses: { name: bizId === BIZ ? 'Салон' : 'Чужой', tz: 'Asia/Bishkek', client_chat_staff_enabled: false } });
const booking = {
    id: BOOKING, biz_id: BIZ, branch_id: HERE, status: 'hold', start_at: '2026-12-17T05:00:00Z', end_at: '2026-12-17T06:00:00Z', staff_id: STAFF,
    client_id: 'client', client_name: null, client_phone: PHONE, client_note: ' Длинные волосы ', client_email: 'client@kezek.test', source: null, promotion_applied: { final_amount: 900 },
    services: { name_ru: 'Стрижка', name_ky: null, name_en: null, price_from: 1000 }, staff: { full_name: 'Айгуль', user_id: 'master' }, booking_services: [],
};

let tables: Record<string, Row[]>;
const from = strictDb(() => tables);
const entry = {
    id: ENTRY, status: 'called', booking_id: BOOKING, staff_id: STAFF, start_at: booking.start_at, end_at: booking.end_at, client_id: 'client', client_name: 'Нурия', client_phone: PHONE,
    services: [{ id: SERVICE, name_ru: 'Стрижка', duration_min: 30, price_from: 1000 }], price: 1000,
};
const ANSWERS: Record<string, unknown> = {
    confirm_booking: null, enqueue_booking_notification: 'event', administrator_client_phone: PHONE, administrator_add_client: 'added',
    mark_booking_attendance_command: { ok: true, status: 'paid', promotion_applied: true, subscription_applied: false, promotion_info: { final_amount: 900 } },
    walk_in_staff_queue: { queue_day: '2026-12-17', settings: { mode: 'staff' }, staff: [{ staff_id: STAFF, name: 'Айгуль', working_today: true, shift: 'open', cash: 5000, entries: [entry] }], revenue: 5000 },
    walk_in_join: { entry, replayed: false },
    walk_in_command_recorded: { entry, changed: true, moved: false, conflict: { booking_id: BOOKING, status: 'paid', client_name: 'Бек', client_phone: PHONE }, notify_event_id: null },
    walk_in_call_next: { entry, changed: true, moved: false, conflict: null, notify_event_id: null },
};
const history = { created_at: booking.start_at, created_by: null, events: [], request: null, actions: { can_cancel: true } };
const rpc = jest.fn();
let actor: string | null;

beforeEach(() => {
    jest.clearAllMocks();
    actor = 'here';
    tables = {
        branch_admins: [
            { user_id: 'here', branch_id: HERE, branches: branch(HERE, BIZ) }, { user_id: 'there', branch_id: THERE, branches: branch(THERE, BIZ) },
            { user_id: 'foreign', branch_id: FOREIGN, branches: branch(FOREIGN, OTHER_BIZ) }, { user_id: 'closed', branch_id: HERE, branches: branch(HERE, BIZ, false) },
        ],
        bookings: [booking], walk_in_queue_entries: [{ id: ENTRY, branch_id: HERE }], staff: [{ id: STAFF, biz_id: BIZ, full_name: 'Айгуль', is_active: true }],
        profiles: [{ id: 'client', full_name: 'Нурия', phone: PHONE }],
        services: [{ id: SERVICE, biz_id: BIZ, branch_id: HERE, active: true, duration_min: 30, name_ru: 'Стрижка', name_ky: null, name_en: null, price_from: 1000 }],
        service_staff: [{ service_id: SERVICE, staff_id: STAFF, is_active: true }],
    };
    rpc.mockImplementation(async (name: string, args: Row) => {
        if (name === 'booking_history') return { data: history, error: null };
        // The one command that alone knows the branch of today (a master sent to another one).
        if (name === 'walk_in_call_next' && args.p_actor !== 'here') return { data: null, error: { message: 'WALK_IN_FORBIDDEN', code: '42501' } };
        return { data: ANSWERS[name], error: null };
    });
    jest.mocked(getServiceClient).mockReturnValue({ from, rpc } as never);
    jest.mocked(resolveRequestAuthContext).mockImplementation(async () => actor
        ? { user: { id: actor }, supabase: { rpc }, authSource: 'cookie' } as never : NextResponse.json({ ok: false, error: 'auth' }, { status: 401 }) as never);
});

const post = (body: unknown = {}) => new Request('http://localhost/api', { method: 'POST', headers: { 'Idempotency-Key': id(1) }, body: JSON.stringify(body) });
const params = (value: object) => ({ params: Promise.resolve(value) });
/** Each route, its SQL command and the refusal for a branch that is not the caller's: a booking or ticket of another branch does not exist. */
const ROUTES: Array<[name: string, command: string, run: () => Promise<Response>, foreign: number]> = [
    ['confirm', 'confirm_booking', () => confirm(post(), params({ id: BOOKING })), 404],
    ['attendance', 'mark_booking_attendance_command', () => attendance(post({ attended: true }), params({ id: BOOKING })), 404],
    ['phone', 'administrator_client_phone', () => phone(post(), params({ id: BOOKING })), 404],
    ['client add', 'administrator_add_client', () => addClient(post({ branch_id: HERE, name: 'Нурия', phone: PHONE })), 403],
    ['queue', 'walk_in_staff_queue', () => queue(new Request(`http://localhost/api?branch_id=${HERE}`)), 403],
    ['queue add', 'walk_in_join', () => queueAdd(post({ branch_id: HERE, staff_id: null, service_ids: [SERVICE], client_name: 'Нурия', client_phone: PHONE })), 403],
    ['queue action', 'walk_in_command_recorded', () => queueAction(post(), params({ id: ENTRY, action: 'start' })), 404],
    ['call next', 'walk_in_call_next', () => callNext(post(), params({ staffId: STAFF })), 404],
];

describe.each(ROUTES)('%s', (name, command, run, foreign) => {
    test('the administrator of this branch works, without a whole number, an account or a sum in the answer', async () => {
        const response = await run();
        const text = await response.text();
        expect([response.status, text]).toEqual([200, expect.any(String)]);
        expect(rpc).toHaveBeenCalledWith(command, expect.anything());
        if (name !== 'phone') expect(text).not.toContain(PHONE);
        expect(text).not.toMatch(/price|promotion|amount|revenue|cash|client_id|client_email|5000|1000|900/);
    });

    // The owner and the manager have their own cabinet: being one does not open this one.
    test.each(['owner', 'manager', 'master', 'client', 'dismissed', 'closed'])('%s has no branch here', async (who) => {
        actor = who;
        expect((await run()).status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('an administrator of another business gets nothing', async () => {
        actor = 'foreign';
        expect((await run()).status).toBe(foreign);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('an administrator of another branch of the same business gets nothing', async () => {
        actor = 'there';
        // Only the command knows where a master works today, and it refuses.
        expect((await run()).status).toBe(name === 'call next' ? 403 : foreign);
        if (name !== 'call next') expect(rpc).not.toHaveBeenCalled();
    });

    test('without an account', async () => {
        actor = null;
        expect((await run()).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a removal works on the next request', async () => {
        expect((await run()).status).toBe(200);
        rpc.mockClear();
        tables.branch_admins = tables.branch_admins.filter(({ user_id }) => user_id !== 'here');
        expect((await run()).status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });
});

test('attendance answers the status alone, and the actor is the session, never the body', async () => {
    expect(await (await attendance(post({ attended: true }), params({ id: BOOKING }))).json()).toEqual({ ok: true, data: { status: 'paid' } });
    expect(rpc).toHaveBeenCalledWith('mark_booking_attendance_command', { p_booking_id: BOOKING, p_biz_id: BIZ, p_actor_id: 'here', p_attended: true });
    expect((await attendance(post({ attended: true, actor_id: 'owner' }), params({ id: BOOKING }))).status).toBe(400);
});

test('the daily limit of numbers is told, and an unknown failure is not', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'ADMINISTRATOR_PHONE_LIMIT', code: 'PT429', details: null, hint: null } });
    expect((await phone(post(), params({ id: BOOKING }))).status).toBe(429);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'relation "x" does not exist', code: '42P01', details: null, hint: null } });
    const response = await phone(post(), params({ id: BOOKING }));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('relation');
});

test('a client is added for the person of the session, and the answer is one word', async () => {
    const add = (body: object) => addClient(post(body));
    const client = { branch_id: HERE, name: ' Нурия ', phone: '0555 123 456' };
    for (const result of ['added', 'existing', 'team']) {
        rpc.mockResolvedValueOnce({ data: result, error: null });
        expect(await (await add(client)).json()).toEqual({ ok: true, data: { result } });
    }
    expect(rpc).toHaveBeenLastCalledWith('administrator_add_client', { p_branch: HERE, p_actor: 'here', p_name: 'Нурия', p_phone: '0555 123 456' });
    rpc.mockClear();
    // No list in one request, no other person as the author, no client without a name or a number.
    for (const body of [{ ...client, actor_id: 'owner' }, { ...client, rows: [] }, { ...client, name: ' ' }, { ...client, phone: '' }, { branch_id: HERE, phone: PHONE }, { ...client, name: 'Н'.repeat(121) }, { ...client, branch_id: 'x' }]) {
        expect([(await add(body)).status, body]).toEqual([400, body]);
    }
    expect(rpc).not.toHaveBeenCalled();
    for (const [message, status, error] of [['ADMINISTRATOR_CLIENT_INVALID', 400, 'validation'], ['ADMINISTRATOR_CLIENT_LIMIT', 429, 'client_limit'], ['CLIENT_IMPORT_LIMIT', 409, 'clients_full'], ['ADMINISTRATOR_FORBIDDEN', 403, 'forbidden'], ['deadlock detected', 500, 'internal']] as const) {
        rpc.mockResolvedValueOnce({ data: null, error: { message, code: 'P0001', details: null, hint: null } });
        const response = await add(client);
        const answer = await response.json();
        expect([response.status, answer.error]).toEqual([status, error]);
        expect(answer.message).not.toContain(message);
    }
});

test('the queue: no client account, a reason to take somebody out, and only known actions', async () => {
    expect((await queueAdd(post({ branch_id: HERE, staff_id: null, service_ids: [SERVICE], client_id: id(2) }))).status).toBe(400);
    expect((await queueAction(post(), params({ id: ENTRY, action: 'remove' }))).status).toBe(400);
    expect((await queueAction(post(), params({ id: ENTRY, action: 'leave' }))).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
    expect((await queueAction(post({ reason_code: 'client_asked' }), params({ id: ENTRY, action: 'remove' }))).status).toBe(200);
    const board = await (await queue(new Request(`http://localhost/api?branch_id=${HERE}`))).json();
    expect(board.data.staff[0].entries[0]).toMatchObject({ client_name: 'Нурия', client_phone_masked: '•••• 34 56' });
});

test('too long a wait: the desk hears until when, in the time of its branch', async () => {
    rpc.mockImplementation(async (name: string) => name === 'walk_in_join'
        ? { data: null, error: { message: 'WALK_IN_WAIT_TOO_LONG', code: 'P0001' } }
        : { data: { available: false, reason: 'wait_too_long', eta_start: '2026-12-17T13:15:00Z', options: [] }, error: null });
    const response = await queueAdd(post({ branch_id: HERE, staff_id: STAFF, service_ids: [SERVICE] }));
    expect(response.status).toBe(409);
    expect((await response.json()).message).toContain('до 19:15');
});

test('the queue beside the bookings by time: names and times, never a number, a sum or a booking of another branch', async () => {
    const later = { id: id(9), start_at: booking.end_at, staff_name: 'Бермет', client_phone: PHONE };
    const member = {
        staff_id: STAFF, name: 'Айгуль', working_today: true, shift: 'open', accepts: true, delay_min: 10, day_end: '2026-12-17T12:00:00Z', cash: 5000,
        bookings: [{ id: BOOKING, start_at: booking.start_at, end_at: booking.end_at, status: 'confirmed', client_name: 'Бек', client_phone: PHONE, price: 1000 }],
        recent: [{ ...entry, status: 'skipped', return_until: '2026-12-17T07:00:00Z' }], entries: [{ ...entry, fits_today: false, booked_ahead: 1, gets_messages: false, later_booking: later }],
    };
    rpc.mockResolvedValue({ data: { queue_day: '2026-12-17', settings: { mode: 'staff', shifts: true }, staff: [member] }, error: null });
    const response = await queue(new Request(`http://localhost/api?branch_id=${HERE}`));
    const text = await response.text();
    const [row] = JSON.parse(text).data.staff;
    expect(row).toMatchObject({ accepts: true, delay_min: 10, day_end: '2026-12-17T12:00:00Z' });
    expect(row.bookings).toEqual([{ id: BOOKING, start_at: booking.start_at, end_at: booking.end_at, status: 'confirmed', client_name: 'Бек' }]);
    expect(row.recent[0]).toMatchObject({ status: 'skipped', return_until: '2026-12-17T07:00:00Z', client_phone_masked: '•••• 34 56' });
    expect(row.entries[0]).toMatchObject({ fits_today: false, booked_ahead: 1, gets_messages: false, later_booking: { start_at: booking.end_at, staff_name: 'Бермет' } });
    expect(text).not.toMatch(/price|cash|5000|1000/);
    for (const hidden of [PHONE, later.id]) expect(text).not.toContain(hidden);
});

test('«Готово, следующий» names who the button showed; «Вернуть в очередь» is a command like the others', async () => {
    expect((await callNext(post({ finish_id: BOOKING, entry_id: ENTRY }), params({ staffId: STAFF }))).status).toBe(200);
    expect(rpc).toHaveBeenLastCalledWith('walk_in_call_next', expect.objectContaining({ p_staff_id: STAFF, p_actor: 'here', p_finish: BOOKING, p_expected: ENTRY }));
    // An older page sends nothing, and then nothing is finished.
    expect((await callNext(new Request('http://localhost/api', { method: 'POST' }), params({ staffId: STAFF }))).status).toBe(200);
    expect(rpc.mock.lastCall?.[1]).not.toHaveProperty('p_finish');
    rpc.mockClear();
    for (const body of [{ finish_id: 'yes' }, { entry_id: 'x' }, { actor_id: 'owner' }]) expect((await callNext(post(body), params({ staffId: STAFF }))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    expect((await queueAction(post(), params({ id: ENTRY, action: 'return' }))).status).toBe(200);
    expect(JSON.stringify(rpc.mock.lastCall)).toContain('"return"');
});

describe('what the pages read', () => {
    const admin = () => getServiceClient();

    test('the branches are the open ones of this account', async () => {
        expect((await loadAdministratorBranches(admin(), 'here')).map((item) => item.id)).toEqual([HERE]);
        for (const who of ['closed', 'owner']) expect(await loadAdministratorBranches(admin(), who)).toEqual([]);
    });

    test('the day and the card carry the name from the profile and a masked number, nothing about money', async () => {
        const branches = await loadAdministratorBranches(admin(), 'here');
        const day = await readDeskDay(admin(), branches[0], '2026-12-17');
        expect(day).toEqual([{
            id: BOOKING, status: 'hold', start_at: booking.start_at, end_at: booking.end_at, staff_id: STAFF, staff_name: 'Айгуль', client_name: 'Нурия',
            client_phone_masked: '•••• 34 56', services: [{ name_ru: 'Стрижка', name_ky: null, name_en: null }], client_note: 'Длинные волосы', walk_in: false,
        }]);
        expect(await readDeskDay(admin(), branches[0], '2026-12-18')).toEqual([]);
        const card = await readDeskBooking(admin(), branches, BOOKING, 'here', Date.parse('2026-12-17T04:00:00Z'));
        expect(card).toMatchObject({ can_confirm: true, can_attend: false, can_no_show: false, branch_id: HERE, duration_min: 60, client_note: 'Длинные волосы' });
        expect(JSON.stringify(card)).not.toMatch(/555123456|client@|price|final_amount|user_id/);
        expect(rpc).toHaveBeenCalledWith('booking_history', { p_booking_id: BOOKING, p_actor_id: 'here' });
    });

    test('«Не пришёл» is not offered for the administrator\'s own visit as a master', async () => {
        const branches = await loadAdministratorBranches(admin(), 'here');
        const card = () => readDeskBooking(admin(), branches, BOOKING, 'here', Date.parse('2026-12-17T07:00:00Z'));
        expect(await card()).toMatchObject({ can_attend: true, can_no_show: true });
        tables.bookings = [{ ...booking, staff: { full_name: 'Эля', user_id: 'here' } }];
        expect(await card()).toMatchObject({ can_attend: true, can_no_show: false });
    });

    test('a booking of another branch is null, like an unknown one', async () => {
        const branches = await loadAdministratorBranches(admin(), 'there');
        expect(await readDeskBooking(admin(), branches, BOOKING, 'there')).toBeNull();
        expect(await holdsBookingBranch(admin(), 'there', BOOKING)).toBe(false);
        expect(await holdsBookingBranch(admin(), 'here', BOOKING)).toBe(true);
        expect(await holdsBookingBranch(admin(), 'here', id(9))).toBe(false);
    });

    test('the form of a new booking has no prices', async () => {
        const [here] = await loadAdministratorBranches(admin(), 'here');
        expect(await readDeskOptions(admin(), here)).toEqual({
            services: [{ id: SERVICE, duration_min: 30, name_ru: 'Стрижка', name_ky: null, name_en: null }], staff: [{ id: STAFF, name: 'Айгуль', service_ids: [SERVICE] }],
        });
    });
});

test('a mask shows the last four digits and never a short number', () => {
    expect([PHONE, '0555 12 34 56', '12345', '', null].map(maskClientPhone)).toEqual(['•••• 34 56', '•••• 34 56', '••••', null, null]);
});
