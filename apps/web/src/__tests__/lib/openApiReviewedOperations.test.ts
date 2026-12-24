/**
 * The four operations that openapi.json marks as reviewed: a request made only from their published description passes the real validators
 * and reaches the database command with the caller's own identity and revision (SWAGGER_SETUP.md).
 */
import openApi from '@/generated/openapi.json';
import { getStaffContextForRequest } from '@/lib/authBiz';
import { runQuickBookGuestHttp } from '@/lib/quickBookGuestHttpService';
import { runQuickHoldHttp } from '@/lib/quickHoldHttpService';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { runStaffShiftCloseHttp } from '@/lib/staffShiftCloseHttpService';
import { runStaffShiftClose } from '@/lib/staffShiftCloseService';
import { runStaffShiftItemsHttp } from '@/lib/staffShiftItemsHttpService';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { bookingRpcResult } from '@/__tests__/lib/bookingRpcMock';

jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getStaffContextForRequest: jest.fn(), getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/staffShiftCloseService', () => ({ runStaffShiftClose: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    ...jest.requireActual('@/lib/rateLimit'),
    checkVerifiedPrincipalRateLimit: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('@/lib/apiMetrics', () => ({ logApiMetric: jest.fn().mockResolvedValue(undefined), getIpAddress: () => 'unit', determineErrorType: () => undefined }));
jest.mock('@/lib/log', () => ({ logError: jest.fn() }));

const HANDLERS = {
    '/api/quick-hold': runQuickHoldHttp,
    '/api/quick-book-guest': runQuickBookGuestHttp,
    '/api/staff/shift/items': runStaffShiftItemsHttp,
    '/api/staff/shift/close': runStaffShiftCloseHttp,
} as const;
type Path = keyof typeof HANDLERS;
type Body = Record<string, unknown>;

const uuid = '11111111-1111-4111-8111-111111111111';
const key = '22222222-2222-4222-8222-222222222222';
const booking = { biz_id: uuid, branch_id: uuid, staff_id: uuid, service_id: uuid, start_at: '2035-01-01T10:00:00Z' };
const rpc = jest.fn();

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ supabase: { rpc }, user: { id: uuid }, authSource: 'bearer' } as never);
    jest.mocked(createSupabaseAdminClient).mockReturnValue({ rpc } as never);
    jest.mocked(getStaffContextForRequest).mockResolvedValue({ supabase: { rpc }, userId: uuid, staffId: uuid, bizId: uuid } as never);
});

function described(path: Path) {
    const operation = openApi.paths[path].post;
    const reference = operation.requestBody.content['application/json'].schema.$ref.split('/').pop() as keyof typeof openApi.components.schemas;
    const schema = openApi.components.schemas[reference] as { required?: string[]; properties: Body };
    return { headers: operation.parameters as { name: string; in: string; required: boolean }[], fields: Object.keys(schema.properties), required: schema.required ?? [] };
}

/** Sends the request to the real handler, after a check that the description knows every header and field of it. */
async function send(path: Path, body: Body, headers: Record<string, string> = {}) {
    const { headers: known, fields, required } = described(path);
    expect(known.filter((header) => header.required).map(({ name }) => name).sort()).toEqual(Object.keys(headers).sort());
    expect(Object.keys(body).filter((name) => !fields.includes(name))).toEqual([]);
    expect(required.filter((name) => !(name in body))).toEqual([]);
    const response = await HANDLERS[path](new Request(`https://unit.invalid${path}`, {
        method: 'POST',
        headers: { Authorization: 'Bearer synthetic-unit-token', 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
    }));
    return { status: response.status, body: await response.json() };
}

test('exactly these four operations are reviewed', () => {
    const reviewed = Object.entries(openApi.paths).flatMap(([path, methods]) => Object.values(methods as Record<string, Body>)
        .filter((operation) => operation['x-contract-status'] !== 'inventory-only').map(() => path));
    expect(reviewed.sort()).toEqual(Object.keys(HANDLERS).sort());
});

test('a booking of a signed-in client passes the validation and keeps the identity of the request', async () => {
    rpc.mockReturnValue(bookingRpcResult({ data: { booking_id: uuid, confirmed: true }, error: null }));
    expect(await send('/api/quick-hold', booking, { 'Idempotency-Key': key })).toEqual({ status: 200, body: { ok: true, data: { booking_id: uuid, staff_id: uuid, confirmed: true } } });
    expect(rpc).toHaveBeenCalledWith('create_confirmed_booking', expect.objectContaining({ p_request_id: key, p_guest_secret: null, p_actor_id: uuid }));
});

test('nobody was chosen: the answer names the master who got the client', async () => {
    rpc.mockReturnValue(bookingRpcResult({ data: { booking_id: uuid, staff_id: key, confirmed: true }, error: null }));
    const answer = await send('/api/quick-hold', { ...booking, any_staff: true }, { 'Idempotency-Key': key });
    expect(answer.body.data).toEqual({ booking_id: uuid, staff_id: key, confirmed: true });
    expect(rpc).toHaveBeenCalledWith('create_confirmed_booking', expect.objectContaining({ p_payload: expect.objectContaining({ any_staff: true, staff_id: uuid }) }));
});

test('a guest booking carries its proof, and services alone are enough', async () => {
    rpc.mockReturnValue(bookingRpcResult({ data: { booking_id: uuid, confirmed: true }, error: null }));
    const { service_id: _service, ...base } = booking;
    const body = { ...base, services: [{ service_id: uuid, duration_min: 30 }], client_name: 'Unit Guest', client_phone: '+996555000111' };
    expect(await send('/api/quick-book-guest', body, { 'Idempotency-Key': key, 'X-Booking-Client-Token': 'a'.repeat(64) })).toMatchObject({ status: 200 });
    expect(rpc).toHaveBeenCalledWith('create_confirmed_booking', expect.objectContaining({
        p_request_id: key, p_guest_secret: 'a'.repeat(64), p_actor_id: null, p_payload: expect.objectContaining({ service_id: uuid }),
    }));
});

test('a booking that fails the validation makes no command', async () => {
    const answer = await send('/api/quick-hold', { ...booking, start_at: '2035-01-01T10:00:00.000Z' }, { 'Idempotency-Key': key });
    expect(answer).toMatchObject({ status: 400, body: { ok: false, error: 'validation' } });
    expect(rpc).not.toHaveBeenCalled();
});

test('saving a shift sends the revision it was made from and returns the rows of the database, with fractions', async () => {
    const item = { id: uuid, clientName: 'Unit', serviceName: 'Service', serviceAmount: 12.5, consumablesAmount: 0, bookingId: null };
    rpc.mockResolvedValue({ data: { ok: true, shift_id: uuid, revision: 8, items: [item] }, error: null });
    const answer = await send('/api/staff/shift/items', { expectedShiftId: uuid, expectedRevision: 7, items: [{ clientId: key, serviceAmount: 12.5 }] });
    expect(rpc).toHaveBeenCalledWith('save_staff_shift_command', expect.objectContaining({
        p_expected_revision: 7, p_expected_shift_id: uuid, p_actor_id: uuid,
        p_items: [expect.objectContaining({ clientId: key, serviceAmount: 12.5, consumablesAmount: 0 })],
    }));
    expect(answer.body.data).toEqual({ shiftId: uuid, revision: 8, items: [item] });
});

test('a stale revision is refused with 409, and nothing is tried again', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '40001', message: 'stale' } });
    const answer = await send('/api/staff/shift/items', { expectedShiftId: uuid, expectedRevision: 7, items: [] });
    expect(answer).toMatchObject({ status: 409, body: { ok: false, error: 'validation' } });
    expect(rpc).toHaveBeenCalledTimes(1);
});

test.each([
    { expectedShiftId: uuid, expectedRevision: null, items: [] },
    { expectedShiftId: uuid, expectedRevision: -1, items: [] },
    { expectedShiftId: uuid, expectedRevision: 1.5, items: [] },
    { expectedShiftId: uuid, expectedRevision: 7, items: [{ serviceAmount: 100000001 }] },
])('saving a shift refuses a wrong revision or amount (%j)', async (body) => {
    expect((await send('/api/staff/shift/items', body)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
});

test('closing a shift answers with its own envelope and keeps the pair of shift and revision', async () => {
    jest.mocked(runStaffShiftClose).mockResolvedValue({ ok: true, shift: { id: uuid, status: 'closed', ledger_revision: 9 } } as never);
    const answer = await send('/api/staff/shift/close', { expectedShiftId: uuid, expectedRevision: 8, totalAmount: 0 });
    expect(runStaffShiftClose).toHaveBeenCalledWith(expect.objectContaining({ expectedShiftId: uuid, expectedRevision: 8, actorId: uuid }));
    expect(answer.body.data.shift).toEqual({ id: uuid, status: 'closed', ledger_revision: 9 });
});
