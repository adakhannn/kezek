import { exportShiftLines, readDailyCashReport, runCashReportHttp, runShiftLinesHttp } from '@/lib/finance/cashReportService';
import { logError } from '@/lib/log';
import { withManagerContext } from '@/lib/withManagerContext';

jest.mock('@/lib/withManagerContext', () => ({ withManagerContext: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logDebug: jest.fn(), logWarn: jest.fn() }));

const BIZ = '11111111-1111-4111-8111-111111111111';
const BRANCH = '22222222-2222-4222-8222-222222222222';
const report = { date: '2026-12-05', branches: [{ branchId: BRANCH, branchName: 'Центр', cash: 300, card: 1100, transfer: 0,
    nonCash: 1100, packageAmount: 0, packageVisits: 0, tips: 150, cashPayouts: 0, expectedCash: 300, linesCount: 3, shiftsCount: 1, openShifts: 0 }] };

function client(answers: Array<{ data: unknown; error: unknown }>) {
    const rpc = jest.fn();
    for (const answer of answers) rpc.mockResolvedValueOnce(answer);
    return { rpc };
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('readDailyCashReport', () => {
    test('passes the business, the actor and the branch to the SQL report', async () => {
        const admin = client([{ data: report, error: null }]);
        const result = await readDailyCashReport(admin as never, { bizId: BIZ, actorId: 'user-1', date: '2026-12-05', branchId: BRANCH });
        expect(result).toEqual({ ok: true, data: report });
        expect(admin.rpc).toHaveBeenCalledWith('read_daily_cash_report', { p_biz_id: BIZ, p_actor_id: 'user-1', p_date: '2026-12-05', p_branch_id: BRANCH });
    });

    test('a foreign branch or business is 403 and the database text never reaches the answer', async () => {
        const admin = client([{ data: null, error: { code: '42501', message: 'REPORT_SCOPE_INVALID' } }]);
        const result = await readDailyCashReport(admin as never, { bizId: BIZ, actorId: 'user-1', date: '2026-12-05' });
        expect(result).toMatchObject({ ok: false, status: 403, error: 'forbidden', message: 'Не удалось получить кассовый отчёт' });
        expect(JSON.stringify(result)).not.toContain('REPORT_SCOPE_INVALID');
    });

    test('an unknown failure is logged and answered with a fixed message', async () => {
        const admin = client([{ data: null, error: { code: 'XX000', message: 'relation "x" does not exist' } }]);
        const result = await readDailyCashReport(admin as never, { bizId: BIZ, actorId: 'user-1', date: '2026-12-05' });
        expect(result).toMatchObject({ ok: false, status: 500, message: 'Не удалось получить кассовый отчёт' });
        expect(JSON.stringify(result)).not.toContain('relation');
        expect(logError).toHaveBeenCalled();
    });
});

describe('exportShiftLines', () => {
    const scope = { bizId: BIZ, actorId: 'owner-1', dateFrom: '2026-12-01', dateTo: '2026-12-31' };

    test('returns the rows of the owner export', async () => {
        const rows = [{ shiftDate: '2026-12-05', serviceAmount: 500, paymentMethod: 'package' }];
        const admin = client([{ data: rows, error: null }]);
        expect(await exportShiftLines(admin as never, scope)).toEqual({ ok: true, data: rows });
        expect(admin.rpc).toHaveBeenCalledWith('export_shift_lines', { p_biz_id: BIZ, p_actor_id: 'owner-1',
            p_date_from: '2026-12-01', p_date_to: '2026-12-31', p_branch_id: null });
    });

    test.each([
        [{ code: '42501', message: 'FINANCE_FORBIDDEN' }, 403, 'Выгрузку может сделать только владелец бизнеса'],
        [{ code: '22023', message: 'REPORT_TOO_LARGE' }, 400, 'Больше 5 000 строк за период — выберите период короче или один филиал.'],
        [{ code: '22023', message: 'REPORT_SCOPE_OR_RANGE_INVALID' }, 400, 'Неверный период отчёта: не больше 366 дней.'],
    ])('maps %j to %i', async (error, status, message) => {
        const admin = client([{ data: null, error }]);
        expect(await exportShiftLines(admin as never, scope)).toMatchObject({ ok: false, status, message });
    });

    test('a reversed period is rejected before the database is asked', async () => {
        const admin = client([]);
        expect(await exportShiftLines(admin as never, { ...scope, dateFrom: '2026-12-31', dateTo: '2026-12-01' })).toMatchObject({ ok: false, status: 400 });
        expect(admin.rpc).not.toHaveBeenCalled();
    });
});

describe('HTTP wrappers', () => {
    function withContext(admin: { rpc: jest.Mock }) {
        (withManagerContext as jest.Mock).mockImplementation(async (_req, _scope, handler) => handler({ admin, bizId: BIZ, userId: 'user-1' }));
    }

    test('cash report defaults to the business today and answers ok/data', async () => {
        const admin = client([
            { data: { todayDate: '2026-12-05', timezone: 'Asia/Bishkek' }, error: null },
            { data: report, error: null },
        ]);
        withContext(admin);
        const response = await runCashReportHttp(new Request('http://localhost/api/dashboard/finance/cash-report'));
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({ ok: true, data: report });
        expect(admin.rpc).toHaveBeenLastCalledWith('read_daily_cash_report', expect.objectContaining({ p_date: '2026-12-05', p_actor_id: 'user-1', p_biz_id: BIZ }));
    });

    test('cash report rejects a malformed date or an unknown parameter', async () => {
        const admin = client([]);
        withContext(admin);
        expect((await runCashReportHttp(new Request('http://localhost/x?date=05.12.2026'))).status).toBe(400);
        expect((await runCashReportHttp(new Request('http://localhost/x?bizId=' + BIZ))).status).toBe(400);
        expect(admin.rpc).not.toHaveBeenCalled();
    });

    test('lines need both dates and answer the period with the rows', async () => {
        const admin = client([{ data: [], error: null }]);
        withContext(admin);
        expect((await runShiftLinesHttp(new Request('http://localhost/x?dateFrom=2026-12-01'))).status).toBe(400);
        const response = await runShiftLinesHttp(new Request(`http://localhost/x?dateFrom=2026-12-01&dateTo=2026-12-31&branchId=${BRANCH}`));
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({ ok: true, data: { dateFrom: '2026-12-01', dateTo: '2026-12-31', lines: [] } });
        expect(admin.rpc).toHaveBeenCalledWith('export_shift_lines', expect.objectContaining({ p_branch_id: BRANCH }));
    });

    test('a manager who is not the owner gets 403 on the lines', async () => {
        const admin = client([{ data: null, error: { code: '42501', message: 'FINANCE_FORBIDDEN' } }]);
        withContext(admin);
        const response = await runShiftLinesHttp(new Request('http://localhost/x?dateFrom=2026-12-01&dateTo=2026-12-31'));
        expect(response.status).toBe(403);
    });
});
