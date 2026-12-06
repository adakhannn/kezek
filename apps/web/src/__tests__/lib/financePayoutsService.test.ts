import { getStaffContextForRequest } from '@/lib/authBiz';
import {
    mapPayoutError,
    readBusinessPayoutsSummary,
    readStaffPayouts,
    recordStaffPayout,
    runBusinessPayoutsHttp,
    runMyPayoutsHttp,
    runStaffPayoutCreateHttp,
    runStaffPayoutsListHttp,
} from '@/lib/finance/payoutsService';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import { withManagerContext } from '@/lib/withManagerContext';

jest.mock('@/lib/withManagerContext', () => ({ withManagerContext: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getStaffContextForRequest: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logDebug: jest.fn(), logWarn: jest.fn() }));

const BIZ = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const BRANCH = '33333333-3333-4333-8333-333333333333';
const KEY = '44444444-4444-4444-8444-444444444444';
const payout = { id: 'p-1', staffId: STAFF, branchId: BRANCH, kind: 'payout', amount: 1000, method: 'cash', reason: null,
    paidAt: '2026-12-10T10:00:00Z', createdBy: 'owner-1', createdByName: 'Owner', createdAt: '2026-12-10T10:00:00Z', replayed: false };
const report = { staffId: STAFF, dateFrom: '2026-12-01', dateTo: '2026-12-31', payouts: [payout],
    totals: { masterShare: 5000, tips: 300, accrued: 5300, paid: 1000, toPay: 4300, outstanding: 4300, closedShifts: 4, openShifts: 0,
        byKind: { payout: 1000, advance: 0, correction: 0 } } };

function client(answers: Array<{ data: unknown; error: unknown }>) {
    const rpc = jest.fn();
    for (const answer of answers) rpc.mockResolvedValueOnce(answer);
    return { rpc };
}
function withContext(admin: { rpc: jest.Mock }) {
    (withManagerContext as jest.Mock).mockImplementation(async (_req, _scope, handler) => handler({ admin, bizId: BIZ, userId: 'owner-1' }));
}
const params = { params: Promise.resolve({ id: STAFF }) };

beforeEach(() => { jest.clearAllMocks(); });

describe('mapPayoutError', () => {
    test.each([
        ['PAYOUT_REASON_REQUIRED', 400, 'Укажите причину корректировки — не короче 3 символов.'],
        ['PAYOUT_DATE_INVALID', 400, 'Дата выплаты не может быть в будущем или старше 400 дней.'],
        ['PAYOUT_INVALID', 400, 'Проверьте выплату: сумма больше нуля (у корректировки — не ноль), способ — наличные, карта или перевод.'],
        ['PAYOUT_REQUEST_CONFLICT', 409, 'Этот запрос уже записал другую выплату. Обновите страницу и повторите.'],
        ['PAYOUT_SCOPE_INVALID', 403, 'Мастер или филиал не найден в этом бизнесе.'],
        ['FINANCE_FORBIDDEN', 403, 'Нет доступа к выплатам этого мастера'],
        ['REPORT_SCOPE_OR_RANGE_INVALID', 400, 'Неверный период отчёта: не больше 366 дней.'],
    ])('%s is %i with a fixed message', (code, status, message) => {
        expect(mapPayoutError({ message: code }, 'fallback')).toMatchObject({ status, message });
    });
    test('anything else is 500 with the fallback, never the database text', () => {
        expect(mapPayoutError({ message: 'relation "x" does not exist' }, 'fallback')).toEqual({ status: 500, error: 'internal', message: 'fallback' });
    });
});

describe('services', () => {
    test('record passes every field and the request id to the SQL command', async () => {
        const admin = client([{ data: payout, error: null }]);
        const result = await recordStaffPayout(admin as never, { bizId: BIZ, actorId: 'owner-1', staffId: STAFF, kind: 'correction',
            amount: -100, method: 'cash', reason: 'Recorded twice', requestId: KEY });
        expect(result).toEqual({ ok: true, data: payout });
        expect(admin.rpc).toHaveBeenCalledWith('record_staff_payout', { p_biz_id: BIZ, p_actor_id: 'owner-1', p_staff_id: STAFF,
            p_kind: 'correction', p_amount: -100, p_method: 'cash', p_reason: 'Recorded twice', p_paid_at: null, p_branch_id: null, p_request_id: KEY });
    });
    test('an unexpected failure is logged and answered with a fixed message', async () => {
        const admin = client([{ data: null, error: { code: 'XX000', message: 'boom' } }]);
        const result = await recordStaffPayout(admin as never, { bizId: BIZ, actorId: 'owner-1', staffId: STAFF, kind: 'payout', amount: 1, method: 'cash' });
        expect(result).toMatchObject({ ok: false, status: 500, message: 'Не удалось записать выплату' });
        expect(logError).toHaveBeenCalled();
    });
    test('a reversed period never reaches the database', async () => {
        const admin = client([]);
        expect(await readStaffPayouts(admin as never, { bizId: BIZ, actorId: 'u', staffId: STAFF, dateFrom: '2026-12-31', dateTo: '2026-12-01' })).toMatchObject({ ok: false, status: 400 });
        expect(await readBusinessPayoutsSummary(admin as never, { bizId: BIZ, actorId: 'u', dateFrom: '2026-12-31', dateTo: '2026-12-01' })).toMatchObject({ ok: false, status: 400 });
        expect(admin.rpc).not.toHaveBeenCalled();
    });
    test('a malformed answer is a 500', async () => {
        const admin = client([{ data: { totals: null }, error: null }]);
        expect(await readStaffPayouts(admin as never, { bizId: BIZ, actorId: 'u', staffId: STAFF, dateFrom: '2026-12-01', dateTo: '2026-12-31' })).toMatchObject({ ok: false, status: 500 });
    });
});

describe('HTTP', () => {
    test('GET a master: managers, the period and the master of the path', async () => {
        const admin = client([{ data: report, error: null }]);
        withContext(admin);
        const response = await runStaffPayoutsListHttp(new Request('http://localhost/x?dateFrom=2026-12-01&dateTo=2026-12-31'), params);
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({ ok: true, data: report });
        expect(admin.rpc).toHaveBeenCalledWith('read_staff_payouts', { p_biz_id: BIZ, p_actor_id: 'owner-1', p_staff_id: STAFF, p_date_from: '2026-12-01', p_date_to: '2026-12-31' });
    });
    test('GET without the period is 400', async () => {
        withContext(client([]));
        expect((await runStaffPayoutsListHttp(new Request('http://localhost/x?dateFrom=2026-12-01'), params)).status).toBe(400);
    });
    test('POST records with the Idempotency-Key; a bad key or body is 400 before the database', async () => {
        const admin = client([{ data: payout, error: null }]);
        withContext(admin);
        const body = JSON.stringify({ kind: 'payout', amount: 1000, method: 'cash' });
        const ok = await runStaffPayoutCreateHttp(new Request('http://localhost/x', { method: 'POST', body, headers: { 'Idempotency-Key': KEY, 'Content-Type': 'application/json' } }), params);
        expect(ok.status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('record_staff_payout', expect.objectContaining({ p_request_id: KEY, p_amount: 1000 }));
        expect((await runStaffPayoutCreateHttp(new Request('http://localhost/x', { method: 'POST', body, headers: { 'Idempotency-Key': 'nope' } }), params)).status).toBe(400);
        expect((await runStaffPayoutCreateHttp(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ kind: 'bonus', amount: 1, method: 'cash' }) }), params)).status).toBe(400);
        expect((await runStaffPayoutCreateHttp(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ kind: 'payout', amount: 1, method: 'cash', bizId: BIZ }) }), params)).status).toBe(400);
        expect(admin.rpc).toHaveBeenCalledTimes(1);
    });
    test('POST of a correction without a reason answers the SQL refusal as 400', async () => {
        withContext(client([{ data: null, error: { code: '22023', message: 'PAYOUT_REASON_REQUIRED' } }]));
        const response = await runStaffPayoutCreateHttp(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ kind: 'correction', amount: -5, method: 'cash' }) }), params);
        expect(response.status).toBe(400);
    });
    test('GET business summary passes the branch', async () => {
        const admin = client([{ data: { dateFrom: '2026-12-01', dateTo: '2026-12-31', branchId: BRANCH, staff: [] }, error: null }]);
        withContext(admin);
        const response = await runBusinessPayoutsHttp(new Request(`http://localhost/x?dateFrom=2026-12-01&dateTo=2026-12-31&branchId=${BRANCH}`));
        expect(response.status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('read_business_payouts_summary', expect.objectContaining({ p_branch_id: BRANCH }));
    });
    test('GET my payouts reads the signed-in master only', async () => {
        const admin = client([{ data: report, error: null }]);
        (getServiceClient as jest.Mock).mockReturnValue(admin);
        (getStaffContextForRequest as jest.Mock).mockResolvedValue({ bizId: BIZ, staffId: STAFF, userId: 'master-1' });
        const response = await runMyPayoutsHttp(new Request('http://localhost/x?dateFrom=2026-12-01&dateTo=2026-12-31'));
        expect(response.status).toBe(200);
        expect(admin.rpc).toHaveBeenCalledWith('read_staff_payouts', expect.objectContaining({ p_actor_id: 'master-1', p_staff_id: STAFF, p_biz_id: BIZ }));
        expect((await runMyPayoutsHttp(new Request('http://localhost/x?dateFrom=2026-12-01&dateTo=2026-12-31&staffId=' + STAFF))).status).toBe(400);
    });
});
