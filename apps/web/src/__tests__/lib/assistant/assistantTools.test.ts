/**
 * The read-only tools of «Помощник»: the business and the user come from the context only (a biz_id the model invents
 * is an input error), inputs are validated, results are capped and carry no contacts, tariff-locked sections come back
 * as {locked, required_plan}.
 */
import { boundedJson, compactReport, executeAssistantTool, firstName, fitReport, withoutFinance, type ToolContext } from '@/lib/assistant/assistantTools';
import { ASSISTANT_LIMITS } from '@/lib/assistant/assistantConfig';
import type { ReportsResponse } from '@/lib/reports/reportsTypes';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/reports/reportsService', () => ({
    readBusinessReports: jest.fn(),
    lockedReportSections: jest.requireActual('@/lib/reports/reportsService').lockedReportSections,
}));
jest.mock('@/lib/dashboardBranchesListService', () => ({ listDashboardBranches: jest.fn() }));
jest.mock('@/lib/dashboardStaffReadService', () => ({ loadDashboardStaffList: jest.fn() }));

const { readBusinessReports } = jest.requireMock('@/lib/reports/reportsService');
const { listDashboardBranches } = jest.requireMock('@/lib/dashboardBranchesListService');
const { loadDashboardStaffList } = jest.requireMock('@/lib/dashboardStaffReadService');

const BRANCH = '123e4567-e89b-42d3-a456-426614174000';
const rpc = jest.fn();
const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
    admin: { rpc, from: jest.fn() } as unknown as ToolContext['admin'],
    supabase: {} as ToolContext['supabase'],
    bizId: 'biz-own',
    userId: 'user-1',
    locale: 'ru',
    planAccess: null,
    today: '2026-12-14',
    ...over,
});
const parse = (content: string) => JSON.parse(content) as Record<string, unknown>;

const report = (over: Partial<ReportsResponse> = {}) => ({
    period: { from: '2026-11-15', to: '2026-12-14', today: '2026-12-14', tz: 'Asia/Bishkek' },
    filters: { branchId: null, staffId: null },
    bookings: { total: 3, done: 2, cancelled: 1, noShow: 0, upcoming: 0, notClosed: 0, noShowRate: 0, online: 1, staffMade: 2, byDay: [] },
    money: null, clients: null, services: null, staff: null, load: null,
    locked: [],
    ...over,
}) as unknown as ReportsResponse;

beforeEach(() => {
    jest.clearAllMocks();
});

describe('scoping', () => {
    test.each([
        ['get_upcoming_load', { days: 3, biz_id: 'biz-other' }],
        ['get_lapsed_clients', { min_days_since_last_visit: 60, limit: 5, biz_id: 'biz-other' }],
        ['list_branches_and_staff', { biz_id: 'biz-other' }],
        ['get_report', { from: '2026-12-01', to: '2026-12-07', sections: ['bookings'], biz_id: 'biz-other' }],
    ])('%s with a made-up biz_id is an input error, nothing is read', async (name, input) => {
        const result = await executeAssistantTool(ctx(), name, input);
        expect(result.isError).toBe(true);
        expect(parse(result.content).error).toBe('invalid_input');
        expect(rpc).not.toHaveBeenCalled();
        expect(readBusinessReports).not.toHaveBeenCalled();
    });

    test('the RPCs get the business and the user of the context', async () => {
        rpc.mockResolvedValue({ data: { from: '2026-12-14', to: '2026-12-16', days: [] }, error: null });
        await executeAssistantTool(ctx(), 'get_upcoming_load', { days: 3 });
        expect(rpc).toHaveBeenCalledWith('assistant_upcoming_load', { p_biz: 'biz-own', p_actor: 'user-1', p_days: 3, p_branch_id: null });
        rpc.mockResolvedValue({ data: { clients: [] }, error: null });
        await executeAssistantTool(ctx(), 'get_lapsed_clients', { min_days_since_last_visit: 60, limit: 5 });
        expect(rpc).toHaveBeenLastCalledWith('assistant_lapsed_clients', { p_biz: 'biz-own', p_actor: 'user-1', p_min_days: 60, p_limit: 5 });
    });

    test('unknown tools and bad inputs are tool errors', async () => {
        expect(parse((await executeAssistantTool(ctx(), 'delete_everything', {})).content).error).toBe('unknown_tool');
        for (const input of [{ days: 15 }, { days: 0 }, { days: 2.5 }, { days: 3, branch_id: 'nope' }]) {
            expect((await executeAssistantTool(ctx(), 'get_upcoming_load', input)).isError).toBe(true);
        }
        expect((await executeAssistantTool(ctx(), 'get_lapsed_clients', { min_days_since_last_visit: 60, limit: ASSISTANT_LIMITS.maxToolRows + 1 })).isError).toBe(true);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a thrown service error becomes a tool error', async () => {
        rpc.mockRejectedValue(new Error('network'));
        const result = await executeAssistantTool(ctx(), 'get_upcoming_load', { days: 3 });
        expect(result).toEqual({ isError: true, content: expect.stringContaining('tool_failed') });
    });
});

describe('results', () => {
    test('lapsed clients: allow-listed fields only, capped', async () => {
        const clients = Array.from({ length: 40 }, (_, i) => ({
            ref: `c_${i}`, firstName: 'Айгуль', visits: 3, lastVisit: '2026-10-01', daysSinceLastVisit: 74, spent: 1000,
            phone: '+996555000001', key: 'p:+996555000001', fullName: 'Айгуль Секретова',
        }));
        rpc.mockResolvedValue({ data: { today: '2026-12-14', minDays: 60, total: 40, clients }, error: null });
        const result = await executeAssistantTool(ctx(), 'get_lapsed_clients', { min_days_since_last_visit: 60, limit: 20 });
        const body = parse(result.content) as { clients: Array<Record<string, unknown>>; total: number };
        expect(body.clients).toHaveLength(ASSISTANT_LIMITS.maxToolRows);
        expect(body.total).toBe(40);
        expect(result.content).not.toMatch(/996|Секретова|p:/);
        expect(Object.keys(body.clients[0]).sort()).toEqual(['daysSinceLastVisit', 'firstName', 'lastVisit', 'ref', 'spent', 'visits']);
    });

    test('branches and staff: no contacts', async () => {
        listDashboardBranches.mockResolvedValue({ ok: true, data: [{ id: BRANCH, name: 'Центр' }] });
        loadDashboardStaffList.mockResolvedValue({ ok: true, data: { rows: [
            { id: 's1', full_name: 'Асель', is_active: true, branch_id: BRANCH, email: 'a@example.test', phone: '+996700000001' },
        ] } });
        const result = await executeAssistantTool(ctx(), 'list_branches_and_staff', {});
        expect(result.isError).toBe(false);
        expect(result.content).not.toMatch(/example\.test|996/);
        expect(parse(result.content).staff).toEqual([{ id: 's1', name: 'Асель', branchId: BRANCH, active: true }]);
        expect(listDashboardBranches.mock.calls[0][0]).toMatchObject({ bizId: 'biz-own' });
        expect(loadDashboardStaffList.mock.calls[0][0]).toMatchObject({ bizId: 'biz-own', userId: 'user-1' });
    });

    test('report: the business and the user of the context, periods over a year refused', async () => {
        readBusinessReports.mockResolvedValue({ ok: true, data: report() });
        const result = await executeAssistantTool(ctx(), 'get_report', { from: '2026-11-15', to: '2026-12-14', sections: ['bookings'] });
        expect(result.isError).toBe(false);
        expect(readBusinessReports.mock.calls[0][1]).toMatchObject({ bizId: 'biz-own', actorId: 'user-1', from: '2026-11-15', to: '2026-12-14' });
        const tooLong = await executeAssistantTool(ctx(), 'get_report', { from: '2025-01-01', to: '2026-12-14', sections: ['bookings'] });
        expect(tooLong.isError).toBe(true);
        expect(readBusinessReports).toHaveBeenCalledTimes(1);
    });

    test('report: tariff-locked sections answer locked with the plan that opens them', async () => {
        const start = { launched: true, plan_code: 'start', status: 'free', features: [], limits: {} };
        readBusinessReports.mockResolvedValue({ ok: true, data: report({ locked: ['money', 'filters'] as never }) });
        const result = await executeAssistantTool(ctx({ planAccess: start as never }), 'get_report',
            { from: '2026-11-15', to: '2026-12-14', sections: ['bookings', 'money'] });
        const body = parse(result.content) as Record<string, unknown>;
        expect(body.money).toEqual({ locked: true, required_plan: 'studio' });
        expect(body.bookings).toBeTruthy();
    });

    test('days without finance: named for the model; a period wholly without it has no sections of zeros', () => {
        const period = { from: '2026-12-03', to: null, visits: 12, package_visits: 1, package_amount: 500 };
        const zero = { turnover: 0, visits: 0 } as never;
        expect(withoutFinance({ off_now: false, whole: false, periods: [] }, zero, ['money'])).toEqual({});
        const part = withoutFinance({ off_now: true, whole: false, periods: [period] }, zero, ['money']);
        expect(part).toMatchObject({ finance_off: { periods: [{ from: '2026-12-03', to: 'now', visitsWithoutAmounts: 12, prepaidPackageVisits: 1, prepaidPackageSom: 500 }] } });
        expect(part).not.toHaveProperty('money');
        const whole = { off_now: true, whole: true, periods: [period] };
        expect(withoutFinance(whole, zero, ['money', 'staff'])).toMatchObject({ money: { not_counted: true }, staff: { not_counted: true } });
        // A shift closed on the day of the switch keeps its figures.
        expect(withoutFinance(whole, { turnover: 700, visits: 1 } as never, ['money'])).not.toHaveProperty('money');
        expect(withoutFinance(null, zero, ['money'])).toMatchObject({ finance_off: { unknown: true } });
    });

    test('compactReport never sends client keys', () => {
        const data = report({
            clients: { served: 2, new: 1, returning: 1, returningRate: 0.5, lapsed: [
                { key: 'p:+996555000001', name: 'Айгуль Секретова', visits: 4, lastVisit: '2026-09-01' },
            ] },
        });
        const json = JSON.stringify(compactReport(data, ['clients'], []));
        expect(json).not.toMatch(/996|p:|Секретова/);
        expect(json).toContain('Айгуль');
    });

    test('first names: a phone or an e-mail typed as a name never reaches the model', async () => {
        expect(firstName('Айгуль Секретова')).toBe('Айгуль');
        expect(firstName('+996555000001 Айгуль')).toBeNull();
        expect(firstName('aigul@example.test')).toBeNull();
        expect(firstName('0555 000 001')).toBeNull();
        expect(firstName('   ')).toBeNull();
        rpc.mockResolvedValue({ data: { clients: [{ ref: 'c_1', firstName: '0555123', visits: 1 }, { ref: 'c_2', firstName: 'Нурлан', visits: 2 }] }, error: null });
        const body = parse((await executeAssistantTool(ctx(), 'get_lapsed_clients', { min_days_since_last_visit: 60, limit: 5 })).content) as { clients: Array<{ firstName: unknown }> };
        expect(body.clients.map((c) => c.firstName)).toEqual([null, 'Нурлан']);
    });

    test('a report over the size cap keeps the sections that fit and marks the rest truncated', () => {
        const half = ASSISTANT_LIMITS.maxToolResultChars / 2;
        const report = { period: { from: 'a', to: 'b' }, bookings: { x: 'b'.repeat(100) }, money: { x: 'm'.repeat(half) }, services: { x: 's'.repeat(half) } };
        const body = JSON.parse(fitReport(report, ['bookings', 'money', 'services'])) as Record<string, unknown>;
        expect(body.period).toEqual({ from: 'a', to: 'b' });
        expect(body.bookings).toEqual(report.bookings);
        expect(body.money).toEqual(report.money);
        expect(body.services).toMatchObject({ truncated: true });
        expect(fitReport({ bookings: { x: 1 } }, ['bookings'])).toBe(JSON.stringify({ bookings: { x: 1 } }));
    });

    test('upcoming load says which statuses it counts', async () => {
        rpc.mockResolvedValue({ data: { from: '2026-12-14', to: '2026-12-14', days: [{ date: '2026-12-14', bookings: 3, pending: 1, confirmed: 1, done: 1, bookedMinutes: 90, staff: [] }] }, error: null });
        const body = parse((await executeAssistantTool(ctx(), 'get_upcoming_load', { days: 1 })).content) as { note: string; days: Array<Record<string, unknown>> };
        expect(body.note).toMatch(/pending, confirmed and done/);
        expect(body.days[0]).toMatchObject({ pending: 1, confirmed: 1, done: 1 });
    });

    test('boundedJson cuts long results to valid JSON under the limit', () => {
        const json = boundedJson({ rows: Array.from({ length: 5000 }, (_, i) => ({ i, name: 'x'.repeat(20) })) });
        expect(json.length).toBeLessThanOrEqual(ASSISTANT_LIMITS.maxToolResultChars);
        expect(() => JSON.parse(json)).not.toThrow();
    });
});
