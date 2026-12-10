import { ALL_LAUNCH_STEPS, launchChecklistFixture } from '../../launchChecklistFixture';
import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import { fetchAnalytics, loadByHour, presetStart, promoShare, rangeError } from '../../../screens/manage/analytics/analyticsData';
import {
    fetchAllStaffFinance,
    financeDateAnchor,
    financePeriodDate,
    shiftFinanceAnchor,
} from '../../../screens/manage/finance/financeData';
import { csvCell, toCsv } from '../../../screens/manage/opsKit/csv';
import { addDaysToDate, dayRangeInclusive, hourInTz, isValidDateString, todayInTz } from '../../../screens/manage/opsKit/dates';
import { formatMoney, formatMoneyRounded, formatNumber, formatShare } from '../../../screens/manage/opsKit/money';
import { fetchOverview, homeFocus, launchStepHint, quickActions, type DashboardOverview } from '../../../screens/manage/overview/overviewData';
import { decisionBody, historyNotice } from '../../../screens/manage/roleApplications/roleApplicationsData';
import { parseFormNumber } from '../../../screens/manage/visitPackages/ManageVisitPackagePlanScreen';
import {
    formatBinding,
    formatDiscount,
    NEW_PLAN_FORM,
    planBenefit,
    planFormError,
    planPayload,
    planTerms,
    sellPackage,
    toggleBranch,
} from '../../../screens/manage/visitPackages/visitPackagesData';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const ru = createTranslate('ru');
const en = createTranslate('en');
const ky = createTranslate('ky');

beforeEach(() => api.mockReset());

describe('money and numbers', () => {
    test('grouped as the website writes them, with the dictionary unit', () => {
        expect(formatNumber(1234567, 'ru')).toBe('1\u00a0234\u00a0567');
        expect(formatNumber(1234567.5, 'en')).toBe('1,234,567.5');
        expect(formatNumber(-1500.256, 'ru')).toBe('−1\u00a0500,26');
        expect(formatNumber(Number.NaN, 'en')).toBe('0');
        expect(formatMoney(15000, ru)).toBe('15\u00a0000 сом');
        expect(formatMoney(15000, en)).toBe('15,000 som');
        expect(formatMoney(0, ky)).toBe('0 сом');
        expect(formatMoneyRounded(999.6, ru)).toBe('1\u00a0000 сом');
    });

    test('shares of a total', () => {
        expect(formatShare(250, 1000)).toBe('25%');
        expect(formatShare(125, 1000, 'ru')).toBe('12,5%');
        expect(formatShare(125, 1000, 'en')).toBe('12.5%');
        expect(formatShare(1, 0)).toBe('0%');
    });
});

describe('business dates', () => {
    test('today and the day bounds follow businesses.tz', () => {
        const now = new Date('2026-11-26T20:30:00Z');
        expect(todayInTz('Asia/Bishkek', now)).toBe('2026-11-27');
        expect(todayInTz('Europe/London', now)).toBe('2026-11-26');
        expect(dayRangeInclusive('2026-11-27', 'Asia/Bishkek')).toEqual({ start: '2026-11-26T18:00:00.000Z', end: '2026-11-27T17:59:59.999Z' });
        expect(hourInTz('2026-11-26T03:15:00Z', 'Asia/Bishkek')).toBe(9);
        expect(addDaysToDate('2026-12-31', 1)).toBe('2027-01-01');
        expect(isValidDateString('2026-02-30')).toBe(false);
        expect(isValidDateString('2026-02-28')).toBe(true);
    });
});

describe('csv', () => {
    test('quotes cells and neutralises formulas, keeps phones', () => {
        expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
        expect(csvCell('+996 555 123')).toBe('"+996 555 123"');
        expect(toCsv([['a', null], [1, 'b;=c']])).toBe('"a",""\n"1","b;\'=c"');
    });
});

describe('analytics', () => {
    test('presets include both ends; the period is checked like on the website', () => {
        expect(presetStart('2026-11-26', 30)).toBe('2026-10-28');
        expect(presetStart('2026-11-26', 7)).toBe('2026-11-20');
        expect(rangeError('', '2026-11-26')).toBe('ops.analytics.dateRequired');
        expect(rangeError('2026-11-31', '2026-12-01')).toBe('ops.analytics.dateFormat');
        expect(rangeError('2026-11-27', '2026-11-26')).toBe('ops.analytics.dateOrder');
        expect(rangeError('2026-11-01', '2026-11-26')).toBeNull();
    });

    test('promo share with two decimals and the load by hour', () => {
        const summary = { period: { startDate: '', endDate: '' }, bookings: { created: 0, confirmedOrPaid: 0 },
            funnel: { homeViews: 0, businessPageViews: 0, bookingFlowStarts: 0, conversionHomeToBooking: 0 },
            revenue: { total: 3000, promoBookings: 1, promoRevenue: 1000 } };
        expect(promoShare(summary)).toBe(33.33);
        expect(promoShare({ ...summary, revenue: { ...summary.revenue, total: 0 } })).toBe(0);
        const hours = loadByHour([
            { date: '2026-11-25', hour: 10, bookingsCount: 2, promoBookingsCount: 1 },
            { date: '2026-11-26', hour: 10, bookingsCount: 3, promoBookingsCount: 0 },
            { date: '2026-11-26', hour: 15, bookingsCount: 1, promoBookingsCount: 0 },
        ]);
        expect(hours).toHaveLength(24);
        expect(hours[10]).toEqual({ hour: 10, total: 5, promo: 1, intensity: 1 });
        expect(hours[15].intensity).toBeCloseTo(1 / 3);
        expect(hours[0]).toEqual({ hour: 0, total: 0, promo: 0, intensity: 0 });
    });

    test('reads the overview for the period and the load for the branch', async () => {
        api.mockImplementation(async (endpoint: string) => endpoint.includes('/overview')
            ? { ok: true, data: { summary: {}, byDay: [] } }
            : { ok: true, data: { period: {}, points: [] } });
        await fetchAnalytics('2026-11-01', '2026-11-26', 'br-1');
        expect(api).toHaveBeenCalledWith('/api/dashboard/analytics/overview?startDate=2026-11-01&endDate=2026-11-26');
        expect(api).toHaveBeenCalledWith('/api/dashboard/analytics/load?startDate=2026-11-01&endDate=2026-11-26&branchId=br-1');
        api.mockResolvedValue({ ok: false });
        await expect(fetchAnalytics('2026-11-01', '2026-11-26', 'all')).rejects.toThrow();
    });
});

describe('finance', () => {
    test('period precision and stepping', () => {
        expect(financePeriodDate('day', '2026-11-26')).toBe('2026-11-26');
        expect(financePeriodDate('month', '2026-11-26')).toBe('2026-11');
        expect(financePeriodDate('year', '2026-11-26')).toBe('2026');
        expect(financeDateAnchor('month', '2026-11')).toBe('2026-11-01');
        expect(shiftFinanceAnchor('day', '2026-11-30', 1)).toBe('2026-12-01');
        expect(shiftFinanceAnchor('month', '2026-01-15', -1)).toBe('2025-12-01');
        expect(shiftFinanceAnchor('month', '2026-12-01', 1)).toBe('2027-01-01');
        expect(shiftFinanceAnchor('year', '2026-11-26', -1)).toBe('2025-01-01');
    });

    test('the totals come from the server; the query carries period, date and branch', async () => {
        const totalStats = { totalAmount: 5000, totalMaster: 2500, totalSalon: 2500, totalConsumables: 300, totalLateMinutes: 0, totalShifts: 2, totalOpenShifts: 1, totalClosedShifts: 1 };
        api.mockResolvedValueOnce({ ok: true, data: { dateFrom: '2026-11-01', branches: [{ id: 'br-1', name: 'Центр' }], staffStats: [], totalStats } });
        const result = await fetchAllStaffFinance('month', '2026-11-26', 'br-1');
        expect(api).toHaveBeenCalledWith('/api/dashboard/finance/all?period=month&date=2026-11&branchId=br-1');
        expect(result.totalStats).toBe(totalStats);
        expect(result.dateFrom).toBe('2026-11-01');

        api.mockResolvedValueOnce({ ok: true, data: { staffStats: [] } });
        await fetchAllStaffFinance('day', null, 'all');
        expect(api).toHaveBeenLastCalledWith('/api/dashboard/finance/all?period=day');
    });
});

describe('visit packages', () => {
    test('the form is checked in the website order', () => {
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: ' ' }, ru)).toBe('Название (русский) обязательно');
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', visit_count: 0 }, ru)).toBe('Количество визитов: от 1 до 1000');
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', validity_days: 4000 }, ru)).toBe('Срок действия: от 1 до 3650 дней');
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', visit_count: Number.NaN }, ru)).toBe('Количество визитов: от 1 до 1000');
        const percentError = 'Скидка в процентах: от 1 до 100';
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', discount_value: 101 }, ru)).toBe(percentError);
        // "12,5" is 12.5 %, as the server takes it, not a silent 12.
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', discount_value: 12.5 }, ru)).toBeNull();
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', discount_value: 12.555 }, ru)).toBe(percentError);
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', discount_value: 0 }, ru)).toBe(percentError);
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', discount_value: Number.NaN }, ru)).toBe(percentError);
        const visitPriceError = 'Цена за визит: больше 0 и не больше 100 000 сом';
        // MOBILE H1: a 0-som fixed price made every visit free.
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', discount_type: 'fixed_price', discount_value: 0 }, ru)).toBe(visitPriceError);
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', discount_type: 'fixed_price', discount_value: 200000 }, ru)).toBe(visitPriceError);
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', discount_type: 'fixed_price', discount_value: 450.5 }, ru)).toBeNull();
        // A prepaid plan has no discount: its hidden fields are not checked.
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет', price: 3000, discount_value: Number.NaN }, ru)).toBeNull();
        expect(planFormError({ ...NEW_PLAN_FORM, name_ru: 'Пакет' }, ru)).toBeNull();
    });

    test('payload: trimmed names, empty branches mean all, is_active only when editing', () => {
        const form = { ...NEW_PLAN_FORM, name_ru: ' 5 визитов ', name_ky: ' ', branch_ids: [], is_active: false };
        expect(planPayload(form, false)).toEqual({
            name_ru: '5 визитов', name_ky: null, name_en: null, visit_count: 5, validity_days: 30,
            discount_type: 'percent', discount_value: 10, service_id: null, branch_ids: null, price: null,
        });
        expect(planPayload(form, true)).toMatchObject({ is_active: false });
        expect(toggleBranch(null, 'a')).toEqual(['a']);
        expect(toggleBranch(['a'], 'a')).toBeNull();
        expect(parseFormNumber('12,5', true)).toBe(12.5);
    });

    test('numbers are read strictly: spaces group thousands, nothing else is dropped or guessed (MOBILE H1)', () => {
        expect(parseFormNumber('1 500', true)).toBe(1500);
        expect(parseFormNumber('1\u00a0500', false)).toBe(1500);
        expect(parseFormNumber(' 30 ', false)).toBe(30);
        expect(parseFormNumber('12.5', true)).toBe(12.5);
        for (const text of ['', '  ', 'abc', '12abc', '-5', '1.2.3']) expect(parseFormNumber(text, true)).toBeNaN();
        expect(parseFormNumber('12.5', false)).toBeNaN();
        expect(parseFormNumber('abc', false)).toBeNaN();
    });

    test('plan texts', () => {
        const plan = { discount_type: 'percent' as const, discount_value: 10, visit_count: 5, validity_days: 30, service_id: null, branch_ids: ['a', 'b'] };
        expect(formatDiscount(plan, ru)).toBe('10%');
        expect(formatDiscount({ ...plan, discount_type: 'fixed_price', discount_value: 450 }, ru)).toBe('450 сом');
        expect(planTerms({ ...plan, discount_type: 'fixed_price', discount_value: 1500 }, ru)).toBe('Визиты: 5, Срок (дней): 30, Цена за визит: 1\u00a0500 сом');
        expect(formatBinding(plan, ru)).toBe('любая услуга, 2 филиала');
        expect(planTerms(plan, ru)).toBe('Визиты: 5, Срок (дней): 30, Скидка: 10%');
        // MOBILE H1/M1: the list says what the plan gives.
        expect(planBenefit({ ...plan, price: null }, ru)).toBe('Скидочная карта · 10%');
        expect(planBenefit({ ...plan, price: null, discount_type: 'fixed_price', discount_value: 450 }, ru)).toBe('Скидочная карта · цена за визит 450 сом');
        expect(planBenefit({ ...plan, price: 3000 }, ru)).toBe('Предоплата · 3\u00a0000 сом');
    });

    test('a sale sends the plan with its Idempotency-Key', async () => {
        api.mockResolvedValueOnce({ ok: true, data: {} });
        await sellPackage('client-1', 'plan-1', '11111111-1111-4111-8111-111111111111');
        expect(api).toHaveBeenCalledWith('/api/dashboard/clients/client-1/visit-packages', expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ plan_id: 'plan-1' }),
            headers: expect.objectContaining({ 'Idempotency-Key': '11111111-1111-4111-8111-111111111111' }),
        }));
        api.mockResolvedValueOnce({ ok: true, data: {} });
        await sellPackage('client-1', 'plan-1', 'key-2', { paymentMethod: 'card', branchId: 'br-2', expectedPrice: 3000 });
        expect(api).toHaveBeenLastCalledWith('/api/dashboard/clients/client-1/visit-packages', expect.objectContaining({
            body: JSON.stringify({ plan_id: 'plan-1', payment_method: 'card', branch_id: 'br-2', expected_price: 3000 }),
        }));
    });
});

describe('staff applications', () => {
    test('the decision body of each action', () => {
        expect(decisionBody({ action: 'approve', branchId: 'br-1', isActive: false, note: 'x' }))
            .toEqual({ action: 'approve', note: undefined, block_days: undefined, block_id: undefined, branch_id: 'br-1', is_active: false });
        expect(decisionBody({ action: 'reject', note: 'Нет опыта', blockDays: 30 }))
            .toEqual({ action: 'reject', note: 'Нет опыта', block_days: 30, block_id: undefined });
        expect(decisionBody({ action: 'unblock', blockId: 'blk-1' }))
            .toEqual({ action: 'unblock', note: undefined, block_days: undefined, block_id: 'blk-1' });
    });

    test('the history notice', () => {
        expect(historyNotice(0, [])).toBeNull();
        expect(historyNotice(2, ['prior_rejection'])).toEqual({
            titleKey: 'ops.applications.history.repeat',
            lines: ['ops.applications.history.scope', 'ops.applications.history.rejected'],
        });
        expect(historyNotice(0, ['something_else'])).toEqual({ titleKey: 'ops.applications.history.title', lines: ['ops.applications.history.other'] });
    });
});

describe('dashboard home', () => {
    const data: DashboardOverview = {
        staffApplications: null, bizName: 'Low Fade', bizCity: null, formattedDate: '2026-11-26T06:00:00Z', timezone: 'Asia/Bishkek',
        bookingsToday: 3, staffActive: 2, servicesActive: 4, branchesCount: 1,
        launchChecklist: launchChecklistFixture(ALL_LAUNCH_STEPS), needOnboarding: false,
        ratingScore: 70, ratingConfigScope: 'global', ratingWeights: null,
    };

    test('pending applications come first, then setup, today and growth', () => {
        expect(homeFocus({ ...data, staffApplications: { pending: 2 } })).toMatchObject({ kind: 'applications', section: 'roleApplications', count: 2 });
        // Setup follows the server checklist: its first unfinished step is explained and opened.
        expect(homeFocus({ ...data, branchesCount: 0, needOnboarding: true, launchChecklist: launchChecklistFixture() })).toMatchObject({
            kind: 'setup', step: { screen: 'branchNew' }, description: { key: 'ops.home.launch.step.branch.noBranch' },
        });
        const noSchedules = launchChecklistFixture(['branch', 'services', 'staff', 'serviceStaff'], { staffSchedule: 2 });
        expect(homeFocus({ ...data, needOnboarding: true, launchChecklist: noSchedules })).toMatchObject({
            kind: 'setup', step: { screen: 'staffSchedule', id: 'st1' }, description: { key: 'ops.home.launch.step.staffSchedule.todo', params: { count: 2 } },
        });
        expect(homeFocus(data)).toMatchObject({ kind: 'today', section: 'bookings' });
        expect(homeFocus({ ...data, bookingsToday: 0 })).toMatchObject({ kind: 'growth', section: 'services' });
        expect(homeFocus({ ...data, staffApplications: { pending: null } }).kind).toBe('today');
    });

    test('step hints: counts, blocked steps and «Сделано»', () => {
        const empty = launchChecklistFixture();
        const hint = (key: string, checklist = empty) => launchStepHint(checklist.steps.find((s) => s.key === key)!, checklist);
        expect(hint('serviceStaff')).toEqual({ key: 'ops.home.launch.step.serviceStaff.blocked' });
        expect(hint('staffSchedule')).toEqual({ key: 'ops.home.launch.step.staffSchedule.blocked' });
        const partly = launchChecklistFixture(['branch', 'services', 'staff'], { serviceStaff: 3 });
        expect(hint('serviceStaff', partly)).toEqual({ key: 'ops.home.launch.step.serviceStaff.todo', params: { count: 3 } });
        expect(hint('branch', partly)).toEqual({ key: 'ops.home.launch.stepDone' });
        const t = createTranslate('ru');
        expect(t('ops.home.launch.step.serviceStaff.todo', { count: 3 })).toBe('Услуг без мастера: 3. Откройте услугу и отметьте, кто её делает.');
    });

    test('an older server without the checklist: no steps, the setup focus keeps its general text', async () => {
        const { launchChecklist: _omitted, ...old } = data;
        (apiRequest as jest.Mock).mockResolvedValueOnce({ ok: true, data: { ...old, needOnboarding: true } });
        const read = await fetchOverview();
        expect(read.launchChecklist).toEqual({ steps: [], ready: false, next: null, scheduleModel: 'explicit' });
        expect(homeFocus(read)).toMatchObject({ kind: 'setup', description: { key: 'ops.home.focus.setupDesc' }, step: undefined });
    });

    test('quick actions match the website: «Добавить филиал» only without a branch, create forms', () => {
        expect(quickActions({ branchesCount: 1 }).map((a) => [a.key, a.section])).toEqual([
            ['openCalendar', 'bookings'], ['addStaff', 'staffNew'], ['addService', 'servicesNew'], ['assignServices', 'staff'],
        ]);
        expect(quickActions({ branchesCount: 0 })[0]).toMatchObject({ key: 'addBranch', section: 'branchesNew' });
    });
});
