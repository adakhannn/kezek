import {
    mapPackageFinanceError,
    readVisitPackageFinance,
    revertVisitPackageUse,
    runRevertVisitPackageUseHttp,
    runVisitPackageFinanceHttp,
} from '@/lib/finance/visitPackageFinanceService';
import { logError } from '@/lib/log';
import { visitPackagePlanPatchSchema, visitPackagePlanSchema } from '@/lib/validation/schemas';
import { withManagerContext } from '@/lib/withManagerContext';

jest.mock('@/lib/withManagerContext', () => ({ withManagerContext: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logDebug: jest.fn(), logWarn: jest.fn() }));

const BIZ = '11111111-1111-4111-8111-111111111111';
const BRANCH = '33333333-3333-4333-8333-333333333333';
const USE = '55555555-5555-4555-8555-555555555555';
const report = {
    dateFrom: '2026-12-01', dateTo: '2026-12-31', branchId: null,
    sales: { count: 1, total: 1000, cash: 1000, card: 0, transfer: 0 },
    advanceRemaining: 666.67, advancePackages: 1, expiredUnused: 0, salesList: [], uses: [],
};

function client(answers: Array<{ data: unknown; error: unknown }>) {
    const rpc = jest.fn();
    for (const answer of answers) rpc.mockResolvedValueOnce(answer);
    return { rpc };
}
function withContext(admin: { rpc: jest.Mock }) {
    (withManagerContext as jest.Mock).mockImplementation(async (_req, _scope, handler) => handler({ admin, bizId: BIZ, userId: 'owner-1' }));
}

beforeEach(() => { jest.clearAllMocks(); });

describe('mapPackageFinanceError', () => {
    test.each([
        ['PACKAGE_REVERT_REASON_REQUIRED', 400, 'Укажите причину отмены — не короче 3 символов.'],
        ['PACKAGE_USE_SHIFT_CLOSED', 400, 'Визит уже учтён в закрытой смене — отменить списание нельзя.'],
        ['PACKAGE_USE_NOT_FOUND', 404, 'Списание визита не найдено в этом бизнесе'],
        ['REPORT_SCOPE_OR_RANGE_INVALID', 400, 'Неверный период отчёта: не больше 366 дней.'],
        ['FINANCE_FORBIDDEN', 403, 'Нет доступа к отчёту по пакетам'],
        ['REPORT_SCOPE_INVALID', 403, 'Нет доступа к отчёту по пакетам'],
    ])('%s is %i with a fixed message', (code, status, message) => {
        expect(mapPackageFinanceError({ message: code }, 'fallback')).toMatchObject({ status, message });
    });
    test('S4: a use of a cancelled package is 409 PACKAGE_CANCELLED; a lock timeout is 409 PACKAGE_BUSY', () => {
        expect(mapPackageFinanceError({ code: 'PT409', message: 'PACKAGE_CANCELLED' }, 'fallback')).toEqual({
            status: 409, error: 'conflict', message: 'Пакет уже отменён. Обновите список.', details: { code: 'PACKAGE_CANCELLED' } });
        expect(mapPackageFinanceError({ code: '55P03', message: 'canceling statement due to lock timeout' }, 'fallback'))
            .toMatchObject({ status: 409, error: 'conflict', details: { code: 'PACKAGE_BUSY' } });
    });
    test('anything else is 500 with the fallback, never the database text', () => {
        expect(mapPackageFinanceError({ message: 'relation "x" does not exist' }, 'fallback')).toEqual({ status: 500, error: 'internal', message: 'fallback' });
    });
});

describe('services', () => {
    test('the report passes the period and the branch; a reversed period never reaches the database', async () => {
        const admin = client([{ data: report, error: null }]);
        expect(await readVisitPackageFinance(admin as never, { bizId: BIZ, actorId: 'u', dateFrom: '2026-12-01', dateTo: '2026-12-31', branchId: BRANCH }))
            .toEqual({ ok: true, data: report });
        expect(admin.rpc).toHaveBeenCalledWith('read_visit_package_finance', { p_biz_id: BIZ, p_actor_id: 'u', p_date_from: '2026-12-01', p_date_to: '2026-12-31', p_branch_id: BRANCH });
        expect(await readVisitPackageFinance(admin as never, { bizId: BIZ, actorId: 'u', dateFrom: '2026-12-31', dateTo: '2026-12-01' })).toMatchObject({ ok: false, status: 400 });
        expect(admin.rpc).toHaveBeenCalledTimes(1);
    });
    test('a malformed report and an unexpected failure are a logged 500', async () => {
        const admin = client([{ data: { sales: null }, error: null }, { data: null, error: { code: 'XX000', message: 'boom' } }]);
        expect(await readVisitPackageFinance(admin as never, { bizId: BIZ, actorId: 'u', dateFrom: '2026-12-01', dateTo: '2026-12-31' }))
            .toMatchObject({ ok: false, status: 500, message: 'Не удалось получить отчёт по пакетам' });
        expect(await revertVisitPackageUse(admin as never, { bizId: BIZ, actorId: 'u', useId: USE, reason: 'Mistake' }))
            .toMatchObject({ ok: false, status: 500, message: 'Не удалось отменить списание визита' });
        expect(logError).toHaveBeenCalledTimes(2);
    });
    test('the undo passes the use and the reason to the SQL command', async () => {
        const admin = client([{ data: { useId: USE, packageId: 'p', remainingVisits: 2, alreadyReverted: false }, error: null }]);
        expect(await revertVisitPackageUse(admin as never, { bizId: BIZ, actorId: 'owner-1', useId: USE, reason: 'Debited twice' }))
            .toMatchObject({ ok: true, data: { remainingVisits: 2 } });
        expect(admin.rpc).toHaveBeenCalledWith('revert_visit_package_use', { p_biz_id: BIZ, p_actor_id: 'owner-1', p_use_id: USE, p_reason: 'Debited twice' });
    });
});

describe('HTTP', () => {
    const params = { params: Promise.resolve({ id: USE }) };
    test('GET the report: managers, the period required, no extra fields', async () => {
        const admin = client([{ data: report, error: null }]);
        withContext(admin);
        const ok = await runVisitPackageFinanceHttp(new Request('http://localhost/x?dateFrom=2026-12-01&dateTo=2026-12-31'));
        expect(ok.status).toBe(200);
        await expect(ok.json()).resolves.toMatchObject({ ok: true, data: report });
        expect((await runVisitPackageFinanceHttp(new Request('http://localhost/x?dateFrom=2026-12-01'))).status).toBe(400);
        expect((await runVisitPackageFinanceHttp(new Request(`http://localhost/x?dateFrom=2026-12-01&dateTo=2026-12-31&bizId=${BIZ}`))).status).toBe(400);
        expect(admin.rpc).toHaveBeenCalledTimes(1);
    });
    test('POST the undo of a use of a cancelled package: 409 with details.code PACKAGE_CANCELLED', async () => {
        withContext(client([{ data: null, error: { code: 'PT409', message: 'PACKAGE_CANCELLED' } }]));
        const res = await runRevertVisitPackageUseHttp(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ reason: 'Debited by mistake' }) }), params);
        expect(res.status).toBe(409);
        await expect(res.json()).resolves.toMatchObject({ ok: false, details: { code: 'PACKAGE_CANCELLED' } });
    });
    test('POST the undo: a reason of at least 3 characters; the closed-shift refusal is a 400', async () => {
        withContext(client([{ data: null, error: { code: '22023', message: 'PACKAGE_USE_SHIFT_CLOSED' } }]));
        const post = (body: unknown) => runRevertVisitPackageUseHttp(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }), params);
        expect((await post({ reason: ' a ' })).status).toBe(400);
        expect((await post({ reason: 'Debited by mistake', bizId: BIZ })).status).toBe(400);
        const refused = await post({ reason: 'Debited by mistake' });
        expect(refused.status).toBe(400);
        await expect(refused.json()).resolves.toMatchObject({ message: 'Визит уже учтён в закрытой смене — отменить списание нельзя.' });
    });
});

describe('plan price', () => {
    const plan = { name_ru: 'Пакет', visit_count: 3, validity_days: 30, discount_type: 'percent', discount_value: 0 };
    test('a price is optional, positive and in tyiyn', () => {
        expect(visitPackagePlanSchema.safeParse(plan).success).toBe(true);
        expect(visitPackagePlanSchema.safeParse({ ...plan, price: 1500 }).success).toBe(true);
        expect(visitPackagePlanSchema.safeParse({ ...plan, price: 19.99 }).success).toBe(true);
        expect(visitPackagePlanSchema.safeParse({ ...plan, price: null }).success).toBe(true);
        for (const price of [0, -1, 10.005, 100000001]) expect(visitPackagePlanSchema.safeParse({ ...plan, price }).success).toBe(false);
        expect(visitPackagePlanPatchSchema.safeParse({ price: null }).success).toBe(true);
    });
});
