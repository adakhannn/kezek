/**
 * The owner reports service (docs/analytics/REPORTS.md): the tariff split, the arguments of business_reports, the
 * refusals as fixed messages without database text, the untitled service name per language. The numbers themselves
 * are SQL and covered by scripts/test-business-reports-isolated.cjs.
 */
import type { PlanAccess } from '@/lib/billing/planAccess';
import { lockedReportSections, readBusinessReports } from '@/lib/reports/reportsService';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
const { logError } = jest.requireMock('@/lib/log');

const access = (features: PlanAccess['features'], launched = true): PlanAccess => ({
    launched, plan_code: 'start', status: 'active', features, limits: { active_staff: 2, branches: 1, whatsapp_monthly: 0 },
});

const report = {
    period: { from: '2026-12-01', to: '2026-12-13', today: '2026-12-13', tz: 'Asia/Bishkek' },
    filters: { branchId: null, staffId: null },
    bookings: { total: 1, done: 1, cancelled: 0, noShow: 0, upcoming: 0, notClosed: 0, noShowRate: 0, online: 1, staffMade: 0, byDay: [] },
    money: { turnover: 1500, visits: 1, avgCheck: 1500, byDay: [] },
    clients: { served: 1, new: 1, returning: 0, returningRate: 0, lapsed: [] },
    services: [{ serviceId: null, name: null, visits: 1, turnover: 1500 }, { serviceId: 's1', name: 'Стрижка', visits: 1, turnover: 1000 }],
    staff: [],
    load: { hourFrom: 9, hourTo: 21, cells: [] },
};

describe('lockedReportSections', () => {
    test('nothing is locked before launch or when access is unknown', () => {
        expect(lockedReportSections(null)).toEqual([]);
        expect(lockedReportSections(access([], false))).toEqual([]);
    });
    test('Старт: only bookings; Студия: no branch analytics; Салон: everything', () => {
        expect(lockedReportSections(access(['finance']))).toEqual(['money', 'clients', 'services', 'staff', 'load', 'filters']);
        expect(lockedReportSections(access(['finance', 'analytics_full']))).toEqual(['staff', 'load', 'filters']);
        expect(lockedReportSections(access(['analytics_full', 'branch_analytics']))).toEqual([]);
    });
});

describe('readBusinessReports', () => {
    const scope = { bizId: 'biz', actorId: 'user', from: '2026-12-01', to: '2026-12-13', branchId: 'b1', staffId: 's1', locale: 'ky' as const };

    test('calls the RPC with the period, filters, language and the open sections', async () => {
        const rpc = jest.fn().mockResolvedValue({ data: report, error: null });
        const result = await readBusinessReports({ rpc } as never, { ...scope, locked: ['staff', 'load', 'filters'] });
        expect(rpc).toHaveBeenCalledWith('business_reports', {
            p_biz_id: 'biz', p_actor_id: 'user', p_from: '2026-12-01', p_to: '2026-12-13',
            p_branch_id: null, p_staff_id: null, p_locale: 'ky', p_sections: ['money', 'clients', 'services'],
        });
        expect(result.ok && result.data.locked).toEqual(['staff', 'load', 'filters']);
    });

    test('filters pass through when they are open; an untitled service gets the localized name', async () => {
        const rpc = jest.fn().mockResolvedValue({ data: report, error: null });
        const result = await readBusinessReports({ rpc } as never, { ...scope, locked: [] });
        expect(rpc.mock.calls[0][1]).toMatchObject({ p_branch_id: 'b1', p_staff_id: 's1' });
        expect(result.ok && result.data.services?.map((s) => s.name)).toEqual(['Аталышы жок', 'Стрижка']);
        const en = await readBusinessReports({ rpc } as never, { ...scope, locale: 'en', locked: [] });
        expect(en.ok && en.data.services?.[0].name).toBe('Untitled');
    });

    test.each([
        ['REPORTS_RANGE_INVALID', '22023', 400, 'Выберите период не длиннее 366 дней, начало не позже окончания.'],
        ['REPORTS_SCOPE_INVALID', '22023', 400, 'Филиал или мастер не найден в вашем бизнесе.'],
        ['REPORTS_FORBIDDEN', '42501', 403, 'Отчёты доступны владельцу, администратору и менеджеру бизнеса.'],
        ['relation "x" does not exist', 'XX000', 500, 'Не удалось построить отчёт. Попробуйте ещё раз.'],
        ['permission denied for function business_reports', '42501', 500, 'Не удалось построить отчёт. Попробуйте ещё раз.'],
    ])('%s -> %i without database text', async (message, code, status, text) => {
        const rpc = jest.fn().mockResolvedValue({ data: null, error: { message, code } });
        const result = await readBusinessReports({ rpc } as never, { ...scope, locked: [] });
        expect(result).toEqual(expect.objectContaining({ ok: false, status, message: text }));
        expect(logError).toHaveBeenCalledTimes(status === 500 ? 1 : 0);
    });

    test('an unexpected shape is a 500, logged', async () => {
        const rpc = jest.fn().mockResolvedValue({ data: { nope: true }, error: null });
        const result = await readBusinessReports({ rpc } as never, { ...scope, locked: [] });
        expect(result).toEqual(expect.objectContaining({ ok: false, status: 500 }));
        expect(logError).toHaveBeenCalled();
    });

    afterEach(() => jest.clearAllMocks());
});
