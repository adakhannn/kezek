/**
 * The digest numbers (docs/digest/WEEKLY_DIGEST.md): the same business_reports call as «Отчёты» for this week and the
 * week before, overdue regulars from assistant_lapsed_clients without phones, next week's load per master, the tariff
 * split (money locked without analytics_full) and the «empty» rule.
 */
import { addDays, buildWeeklyDigestData, clientDisplayName, metric, staffLevel } from '@/lib/weeklyDigest/weeklyDigestData';

jest.mock('@/lib/billing/planAccess', () => ({ readPlanAccess: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
const { readPlanAccess } = jest.requireMock('@/lib/billing/planAccess');

const NETWORK = { launched: true, plan_code: 'pro', status: 'active', features: ['analytics_full', 'branch_analytics'], limits: {} };
const SALON = { launched: true, plan_code: 'salon', status: 'active', features: ['analytics_full'], limits: {} };
const START = { launched: true, plan_code: 'start', status: 'free', features: [], limits: {} };

function report(from: string, to: string, bookings: { total: number; noShow: number; cancelled: number }, money: { turnover: number; visits: number } | null) {
    return {
        period: { from, to, today: '2026-12-14', tz: 'Asia/Bishkek' },
        filters: { branchId: null, staffId: null },
        bookings: { ...bookings, done: 0, upcoming: 0, notClosed: 0, noShowRate: null, online: 0, staffMade: 0, byDay: [] },
        money: money ? { ...money, avgCheck: null, byDay: [] } : null,
        clients: null, services: null, staff: null, load: null,
    };
}

function makeAdmin(overrides: Partial<Record<string, unknown>> = {}) {
    const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => {
        if (name in overrides) return overrides[name] as never;
        if (name === 'business_reports') {
            return args.p_from === '2026-12-07'
                ? { data: report('2026-12-07', '2026-12-13', { total: 30, noShow: 2, cancelled: 1 }, args.p_sections && (args.p_sections as string[]).includes('money') ? { turnover: 15400, visits: 22 } : null), error: null }
                : { data: report('2026-11-30', '2026-12-06', { total: 25, noShow: 0, cancelled: 3 }, (args.p_sections as string[]).includes('money') ? { turnover: 14000, visits: 25 } : null), error: null };
        }
        if (name === 'read_finance_off_periods') return { data: { off_now: false, whole: false, periods: [] }, error: null };
        if (name === 'assistant_lapsed_clients') {
            return { data: { total: 4, regulars: 7, clients: [
                { ref: 'c1', firstName: 'Айгуль', lastInitial: 'Б', visits: 6, lastVisit: '2026-10-20', daysSinceLastVisit: 55, spent: 9000 },
                { ref: 'c2', firstName: '+996555123456', lastInitial: null, visits: 5, lastVisit: '2026-10-01', daysSinceLastVisit: 74 },
                { ref: 'c3', firstName: 'Бакыт', lastInitial: null, visits: 3, lastVisit: '2026-11-01', daysSinceLastVisit: 43 },
                { ref: 'c4', firstName: 'Эрмек', lastInitial: 'К', visits: 1, lastVisit: '2026-11-02', daysSinceLastVisit: 42 },
            ] }, error: null };
        }
        if (name === 'assistant_upcoming_load') {
            return { data: { from: '2026-12-14', to: '2026-12-20', tz: 'Asia/Bishkek', days: [
                { date: '2026-12-14', bookings: 3, staff: [{ staffId: 's1', name: 'Азамат', bookings: 2, bookedMinutes: 120 }, { staffId: 's2', name: 'Нурбек', bookings: 1, bookedMinutes: 30 }] },
                { date: '2026-12-15', bookings: 1, staff: [{ staffId: 's1', name: 'Азамат', bookings: 1, bookedMinutes: 60 }] },
            ] }, error: null };
        }
        return { data: null, error: { code: 'X' } };
    });
    const from = jest.fn((table: string) => {
        if (table === 'staff') {
            const chain = { select: () => chain, eq: () => chain, then: (resolve: (v: unknown) => void) => resolve({ data: [
                { id: 's1', full_name: 'Азамат' }, { id: 's2', full_name: 'Нурбек' }, { id: 's3', full_name: 'Мира' },
            ], error: null }) };
            return chain;
        }
        if (table === 'billing_plans') {
            return { select: async () => ({ data: [
                { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon', features: ['analytics_full'], is_public: true, sort: 2, price_month_som: 990 },
                { code: 'pro', name_ru: 'Сеть', name_ky: null, name_en: null, features: ['analytics_full', 'branch_analytics'], is_public: true, sort: 3, price_month_som: 1990 },
                { code: 'start', name_ru: 'Старт', name_ky: null, name_en: null, features: [], is_public: true, sort: 1, price_month_som: 0 },
            ], error: null }) };
        }
        throw new Error(`unexpected table ${table}`);
    });
    return { rpc, from } as never as Parameters<typeof buildWeeklyDigestData>[0] & { rpc: jest.Mock };
}

const input = { bizId: 'biz-1', ownerId: 'owner-1', weekStart: '2026-12-07' };

describe('weekly digest data', () => {
    beforeEach(() => readPlanAccess.mockResolvedValue(NETWORK));

    test('this week and the week before through the Reports call (Monday–Sunday, owner as the actor)', async () => {
        const admin = makeAdmin();
        const { data, empty } = await buildWeeklyDigestData(admin, input);
        const calls = admin.rpc.mock.calls.filter(([name]) => name === 'business_reports').map(([, args]) => args);
        expect(calls).toEqual(expect.arrayContaining([
            expect.objectContaining({ p_biz_id: 'biz-1', p_actor_id: 'owner-1', p_from: '2026-12-07', p_to: '2026-12-13', p_sections: ['money'] }),
            expect.objectContaining({ p_from: '2026-11-30', p_to: '2026-12-06', p_sections: ['money'] }),
        ]));
        expect(data.money).toEqual({ locked: false, turnover: { value: 15400, previous: 14000, change_pct: 10 }, visits: { value: 22, previous: 25, change_pct: -12 } });
        expect(data.bookings).toEqual({
            total: { value: 30, previous: 25, change_pct: 20 },
            no_show: { value: 2, previous: 0, change_pct: null },
            cancelled: { value: 1, previous: 3, change_pct: -67 },
        });
        expect(data.tz).toBe('Asia/Bishkek');
        expect(empty).toBe(false);
    });

    test('a day without finance in either week: no turnover, no visits, no comparison, the days are named', async () => {
        const off = { off_now: false, whole: false, periods: [{ from: '2026-12-03', to: '2026-12-08', visits: 9, package_visits: 0, package_amount: 0 }] };
        const admin = makeAdmin({ read_finance_off_periods: { data: off, error: null } });
        const { data } = await buildWeeklyDigestData(admin, input);
        expect(admin.rpc).toHaveBeenCalledWith('read_finance_off_periods', { p_biz: 'biz-1', p_actor: 'owner-1', p_from: '2026-11-30', p_to: '2026-12-13' });
        expect(data.money).toEqual({ locked: true, required_plan: null });
        expect(data.finance_off).toEqual(off);
        expect(data.bookings.total.value).toBe(30);
    });

    test('the days could not be read: the build fails and is tried again, it never sends zeros', async () => {
        const admin = makeAdmin({ read_finance_off_periods: { data: null, error: { code: '57014' } } });
        await expect(buildWeeklyDigestData(admin, input)).rejects.toThrow('finance_off_failed');
    });

    test('overdue regulars: 2+ visits, at most three, first name and initial, never a phone', async () => {
        const { data } = await buildWeeklyDigestData(makeAdmin(), input);
        // total: the real count of overdue regulars from SQL, not only the rows read.
        expect(data.lapsed).toEqual({ locked: false, total: 7, clients: [
            { name: 'Айгуль Б.', visits: 6, last_visit: '2026-10-20', days_since: 55 },
            { name: 'Бакыт', visits: 3, last_visit: '2026-11-01', days_since: 43 },
        ] });
        expect(JSON.stringify(data)).not.toMatch(/996|555123456|spent|ref/);
    });

    test('next week per active master, sorted by booked time, with busy / free levels', async () => {
        const admin = makeAdmin();
        const { data } = await buildWeeklyDigestData(admin, input);
        expect(admin.rpc).toHaveBeenCalledWith('assistant_upcoming_load', expect.objectContaining({ p_biz: 'biz-1', p_actor: 'owner-1', p_days: 7 }));
        expect(data.upcoming).toEqual({
            from: '2026-12-14', to: '2026-12-20', bookings: 4, booked_minutes: 210,
            staff: { locked: false, rows: [
                { staff_id: 's1', name: 'Азамат', bookings: 3, booked_minutes: 180, level: 'busy' },
                { staff_id: 's2', name: 'Нурбек', bookings: 1, booked_minutes: 30, level: 'free' },
                { staff_id: 's3', name: 'Мира', bookings: 0, booked_minutes: 0, level: 'free' },
            ] },
        });
    });

    test('a catch-up build on Tuesday reads the load from that day to the Sunday after the week', async () => {
        const admin = makeAdmin();
        await buildWeeklyDigestData(admin, { ...input, today: '2026-12-15' });
        expect(admin.rpc).toHaveBeenCalledWith('assistant_upcoming_load', expect.objectContaining({ p_days: 6 }));
    });

    test('a plan without staff analytics: the per-master rows are not read; the totals stay', async () => {
        readPlanAccess.mockResolvedValue(SALON);
        const admin = makeAdmin();
        const { data } = await buildWeeklyDigestData(admin, input);
        expect(admin.from).not.toHaveBeenCalledWith('staff');
        expect(data.upcoming).toEqual({ from: '2026-12-14', to: '2026-12-20', bookings: 4, booked_minutes: 210,
            staff: { locked: true, required_plan: { code: 'pro', name_ru: 'Сеть', name_ky: null, name_en: null } } });
        expect(JSON.stringify(data.upcoming)).not.toMatch(/Азамат|Нурбек/);
        expect(data.lapsed.locked).toBe(false);
        expect(data.money.locked).toBe(false);
    });

    test('a plan without full analytics: money is not computed and names the cheapest plan that has it', async () => {
        readPlanAccess.mockResolvedValue(START);
        const admin = makeAdmin();
        const { data } = await buildWeeklyDigestData(admin, input);
        const sections = admin.rpc.mock.calls.filter(([name]) => name === 'business_reports').map(([, args]) => args.p_sections);
        expect(sections).toEqual([[], []]);
        expect(data.money).toEqual({ locked: true, required_plan: { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon' } });
        // As in «Отчёты»: the clients section is locked too (not read at all); bookings stay.
        expect(admin.rpc).not.toHaveBeenCalledWith('assistant_lapsed_clients', expect.anything());
        expect(data.lapsed).toEqual({ locked: true, required_plan: { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon' } });
        expect(data.upcoming.staff).toEqual({ locked: true, required_plan: { code: 'pro', name_ru: 'Сеть', name_ky: null, name_en: null } });
        expect(data.bookings.total.value).toBe(30);
    });

    test('nothing in either week and nothing booked: empty (no letter)', async () => {
        const admin = makeAdmin({
            business_reports: { data: report('2026-12-07', '2026-12-13', { total: 0, noShow: 0, cancelled: 0 }, { turnover: 0, visits: 0 }), error: null },
            assistant_upcoming_load: { data: { from: '2026-12-14', to: '2026-12-20', days: [] }, error: null },
        });
        expect((await buildWeeklyDigestData(admin, input)).empty).toBe(true);
    });

    test('a failing source or unknown plan access throws a coded error (the worker retries)', async () => {
        await expect(buildWeeklyDigestData(makeAdmin({ assistant_lapsed_clients: { data: null, error: { code: '42501' } } }), input))
            .rejects.toMatchObject({ code: 'lapsed_failed' });
        await expect(buildWeeklyDigestData(makeAdmin({ business_reports: { data: null, error: { code: '42501', message: 'REPORTS_FORBIDDEN' } } }), input))
            .rejects.toMatchObject({ name: 'DigestBuildError' });
        readPlanAccess.mockResolvedValue(null);
        await expect(buildWeeklyDigestData(makeAdmin(), input)).rejects.toMatchObject({ code: 'plan_access_unavailable' });
    });

    test('helpers: calendar weeks, percentages, levels and display names', () => {
        expect(addDays('2026-12-28', 6)).toBe('2027-01-03');
        expect(addDays('2026-03-02', -7)).toBe('2026-02-23');
        expect(metric(110, 100)).toEqual({ value: 110, previous: 100, change_pct: 10 });
        expect(metric(5, 0).change_pct).toBeNull();
        expect(staffLevel(70, 100)).toBe('busy');
        expect(staffLevel(50, 100)).toBe('normal');
        expect(staffLevel(30, 100)).toBe('free');
        expect(clientDisplayName('Aida', 'k')).toBe('Aida K.');
        expect(clientDisplayName('Aida', '7')).toBe('Aida');
        expect(clientDisplayName('a@b.kg', null)).toBeNull();
        expect(clientDisplayName('  ', null)).toBeNull();
    });
});
