/**
 * GET /api/dashboard/reports (docs/analytics/REPORTS.md): manager context, query validation (400, never 500),
 * the default period from the business calendar, the tariff split from readPlanAccess (fail open) and the answer.
 */
import { GET } from '@/app/api/dashboard/reports/route';

jest.mock('@/lib/withManagerContext', () => ({ withManagerContext: jest.fn() }));
jest.mock('@/lib/billing/planAccess', () => ({ readPlanAccess: jest.fn() }));
jest.mock('@/lib/finance/reportSnapshot', () => ({ readFinanceReportToday: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { withManagerContext } = jest.requireMock('@/lib/withManagerContext');
const { readPlanAccess } = jest.requireMock('@/lib/billing/planAccess');
const { readFinanceReportToday } = jest.requireMock('@/lib/finance/reportSnapshot');
const { headers } = jest.requireMock('next/headers');

const BRANCH = '123e4567-e89b-42d3-a456-426614174000';
const rpc = jest.fn();
const data = {
    period: { from: '2026-11-14', to: '2026-12-13', today: '2026-12-13', tz: 'Asia/Bishkek' },
    filters: { branchId: null, staffId: null },
    bookings: { total: 0, done: 0, cancelled: 0, noShow: 0, upcoming: 0, notClosed: 0, noShowRate: null, online: 0, staffMade: 0, byDay: [] },
    money: null, clients: null, services: null, staff: null, load: null,
};
const get = (query = '') => GET(new Request(`http://localhost/api/dashboard/reports${query}`));

describe('GET /api/dashboard/reports', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        withManagerContext.mockImplementation(async (_req: Request, _scope: string, handler: (ctx: unknown) => unknown) =>
            handler({ admin: { rpc }, bizId: 'biz-1', userId: 'user-1' }));
        readPlanAccess.mockResolvedValue(null);
        readFinanceReportToday.mockResolvedValue('2026-12-13');
        headers.mockResolvedValue(new Headers());
        rpc.mockResolvedValue({ data, error: null });
    });

    test('default period: the last 30 days by the business today; nothing locked when access is unknown', async () => {
        const response = await get();
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('business_reports', expect.objectContaining({
            p_biz_id: 'biz-1', p_actor_id: 'user-1', p_from: '2026-11-14', p_to: '2026-12-13', p_locale: 'ru',
            p_sections: ['money', 'clients', 'services', 'staff', 'load'],
        }));
        const body = await response.json();
        expect(body).toEqual({ ok: true, data: { ...data, locked: [] } });
    });

    test('explicit period, filters and language; the app header picks the language when the query has none', async () => {
        await get(`?from=2026-12-01&to=2026-12-07&branchId=${BRANCH}&locale=en`);
        expect(rpc.mock.calls[0][1]).toMatchObject({ p_from: '2026-12-01', p_to: '2026-12-07', p_branch_id: BRANCH, p_locale: 'en' });
        headers.mockResolvedValue(new Headers({ 'x-kezek-locale': 'ky' }));
        await get('?from=2026-12-01&to=2026-12-07');
        expect(rpc.mock.calls[1][1]).toMatchObject({ p_locale: 'ky' });
        expect(readFinanceReportToday).not.toHaveBeenCalled();
    });

    test('a Старт plan gets bookings only and the filters are dropped', async () => {
        readPlanAccess.mockResolvedValue({ launched: true, plan_code: 'start', status: 'free', features: [], limits: {} });
        const body = await (await get(`?branchId=${BRANCH}`)).json();
        expect(rpc.mock.calls[0][1]).toMatchObject({ p_branch_id: null, p_sections: [] });
        expect(body.data.locked).toEqual(['money', 'clients', 'services', 'staff', 'load', 'filters']);
    });

    test.each([
        ['?from=2026-13-01', 'bad date'],
        ['?branchId=nope', 'bad uuid'],
        ['?locale=de', 'unknown language'],
        ['?from=2026-12-10&to=2026-12-01', 'from after to'],
        ['?from=2025-01-01&to=2026-12-13', 'longer than 366 days'],
    ])('%s -> 400 (%s), no RPC', async (query) => {
        const response = await get(query);
        expect(response.status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a foreign branch is a 400 from SQL, not a 500', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'REPORTS_SCOPE_INVALID' } });
        const response = await get(`?branchId=${BRANCH}`);
        expect(response.status).toBe(400);
        expect((await response.json()).message).toBe('Филиал или мастер не найден в вашем бизнесе.');
    });

    test('a master is refused by SQL with 403', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'REPORTS_FORBIDDEN' } });
        expect((await get()).status).toBe(403);
    });

    test('the business calendar failing is a 500 with a fixed text', async () => {
        readFinanceReportToday.mockRejectedValue(new Error('boom'));
        const response = await get();
        expect(response.status).toBe(500);
        expect((await response.json()).message).toBe('Не удалось построить отчёт. Попробуйте ещё раз.');
    });
});
