import { ALL_LAUNCH_STEPS, launchChecklistFixture } from '../../launchChecklistFixture';
import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import {
    fetchAllStaffFinance,
    financeDateAnchor,
    financePeriodDate,
    shiftFinanceAnchor,
} from '../../../screens/manage/finance/financeData';
import { csvCell, toCsv } from '../../../screens/manage/opsKit/csv';
import { addDaysToDate, dayRangeInclusive, hourInTz, isValidDateString, todayInTz } from '../../../screens/manage/opsKit/dates';
import { formatMoney, formatMoneyRounded, formatNumber, formatShare } from '../../../screens/manage/opsKit/money';
import {
    fetchOverview, homeFocus, isLaunching, launchStepText, launchTold, QUICK_ACTIONS, type DashboardOverview, type LaunchStep,
} from '../../../screens/manage/overview/overviewData';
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
        expect(planBenefit({ ...plan, price: null }, ru)).toBe('Клубная карта · 10%');
        expect(planBenefit({ ...plan, price: null, discount_type: 'fixed_price', discount_value: 450 }, ru)).toBe('Клубная карта · цена за визит 450 сом');
        expect(planBenefit({ ...plan, price: 3000 }, ru)).toBe('Предоплата · 3\u00a0000 сом');
    });

    test('a sale sends the plan with its Idempotency-Key', async () => {
        api.mockResolvedValue({ ok: true, data: {} });
        await sellPackage('biz-1', 'client-1', 'plan-1', '11111111-1111-4111-8111-111111111111');
        expect(api).toHaveBeenCalledWith('/api/dashboard/clients/client-1/visit-packages', expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ plan_id: 'plan-1' }),
            headers: expect.objectContaining({ 'Idempotency-Key': '11111111-1111-4111-8111-111111111111', 'X-Kezek-Biz-Id': 'biz-1' }),
        }));
        api.mockResolvedValue({ ok: true, data: {} });
        await sellPackage('biz-1', 'client-1', 'plan-1', 'key-2', { paymentMethod: 'card', branchId: 'br-2', expectedPrice: 3000 });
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

    test('the focus: applications first, then today and growth, and nothing before the first client can come or has come', () => {
        expect(homeFocus({ ...data, staffApplications: { pending: 2 } })).toMatchObject({ kind: 'applications', section: 'roleApplications', count: 2 });
        expect(homeFocus(data)).toMatchObject({ kind: 'today', section: 'bookings' });
        expect(homeFocus({ ...data, bookingsToday: 0 })).toMatchObject({ kind: 'growth', section: 'services' });
        expect(homeFocus({ ...data, staffApplications: { pending: null } })).toMatchObject({ kind: 'today' });
        // The launch steps say it all.
        expect(homeFocus({ ...data, launchChecklist: launchChecklistFixture() })).toBeNull();
        expect(homeFocus({ ...data, hadClients: false })).toBeNull();
        expect(homeFocus({ ...data, hadClients: false, staffApplications: { pending: 1 } })).toMatchObject({ kind: 'applications' });
    });

    test('a launch step in words: its name, what is left there and the button that opens the place', () => {
        const step = (key: LaunchStep['key'], missing = 0) => launchChecklistFixture([], { [key]: missing }).steps.find((s) => s.key === key)!;
        const words = (from: LaunchStep) => {
            const { title, hint, action } = launchStepText(from);
            return [ru(title), ru(hint.key, hint.params), ru(action)];
        };
        expect(words(step('branch'))).toEqual(['Филиал и часы работы', 'Добавьте филиал и укажите часы работы.', 'Добавить филиал']);
        // The branch is there already: only its hours are missing.
        expect(words({ ...step('branch'), target: { screen: 'branchHours', id: 'b1', name: 'Центр' } }))
            .toEqual(['Филиал и часы работы', 'Укажите часы работы филиала «Центр».', 'Указать часы работы']);
        expect(words(step('serviceStaff', 3)))
            .toEqual(['Кто какие услуги делает', 'Услуг без мастера: 3. Откройте услугу и отметьте, кто её делает.', 'Отметить мастеров']);
    });

    test('a business that cannot be booked is being launched until it is told that it can', async () => {
        const answer = async (launchChecklist: DashboardOverview['launchChecklist']) => {
            (apiRequest as jest.Mock).mockResolvedValueOnce({ ok: true, data: { ...data, launchChecklist } });
            await fetchOverview('biz-launch');
        };
        await answer(launchChecklistFixture(ALL_LAUNCH_STEPS));
        expect(isLaunching('biz-launch')).toBe(false);
        await answer(launchChecklistFixture(['branch']));
        expect(isLaunching('biz-launch')).toBe(true);
        // The good news is read, not told yet.
        await answer(launchChecklistFixture(ALL_LAUNCH_STEPS));
        expect(isLaunching('biz-launch')).toBe(true);
        launchTold('biz-launch');
        expect(isLaunching('biz-launch')).toBe(false);
    });

    test('an older server without the checklist: no steps are shown', async () => {
        const { launchChecklist: _omitted, ...old } = data;
        (apiRequest as jest.Mock).mockResolvedValueOnce({ ok: true, data: { ...old, needOnboarding: true } });
        const read = await fetchOverview('biz-1');
        expect(apiRequest).toHaveBeenLastCalledWith('/api/dashboard/overview', { headers: { 'X-Kezek-Biz-Id': 'biz-1' } });
        expect(read.launchChecklist).toEqual({ steps: [], ready: false, bookable: false });
        launchTold('biz-1');
    });

    test('a server that does not say whether anybody can be booked: only a finished setup counts', async () => {
        const answer = async (done: Parameters<typeof launchChecklistFixture>[0]) => {
            const { bookable: _omitted, ...launchChecklist } = launchChecklistFixture(done);
            (apiRequest as jest.Mock).mockResolvedValueOnce({ ok: true, data: { ...data, launchChecklist } });
            return (await fetchOverview('biz-1')).launchChecklist.bookable;
        };
        expect(await answer(ALL_LAUNCH_STEPS)).toBe(true);
        expect(await answer(['branch'])).toBe(false);
    });

    test('quick actions match the website: the calendar and the create forms', () => {
        expect(QUICK_ACTIONS.map((a) => [a.key, a.section])).toEqual([
            ['openCalendar', 'bookings'], ['addStaff', 'staffNew'], ['addService', 'servicesNew'], ['assignServices', 'staff'],
        ]);
    });
});
