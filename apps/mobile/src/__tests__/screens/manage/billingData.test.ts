import { ApiError } from '@shared-client/api';

import { createTranslate } from '../../../i18n';
import { apiRequest } from '../../../lib/api';
import {
    aiCountText,
    aiPlanLines,
    aiTrialNotes,
    aiUsageRows,
    billingErrorMessage,
    branchPlanLimitText,
    buyerFormErrors,
    daysUntil,
    formatCount,
    fetchBillingOverview,
    firstChooseStep,
    formatTyiyn,
    invoiceView,
    isCurrentPlan,
    isOverLimit,
    issueInvoice,
    planChoice,
    planNameByCode,
    planState,
    prelaunchUsageRows,
    previousDay,
    qrSource,
    reportFormErrors,
    reportPayload,
    staffLimitLine,
    usageRows,
    type BillingPlan,
    type Entitlements,
} from '../../../screens/manage/billing/billingData';
import { planErrorMessage, planRefusal } from '../../../screens/manage/billing/planErrors';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const tRu = createTranslate('ru');
const tEn = createTranslate('en');
const tKy = createTranslate('ky');

const plan = (code: string, month: number, staff: number | null, features: string[] = []): BillingPlan => ({
    code, name_ru: code, name_ky: null, name_en: null, price_month_som: month, price_year_som: month * 10,
    max_active_staff: staff, max_branches: 1, whatsapp_monthly_quota: 0, features: features as BillingPlan['features'], sort: 0,
});
const PLANS = [plan('start', 0, 2), plan('studio', 990, 5), plan('salon', 2490, 12), plan('network', 4990, null)];

const ent = (patch: Partial<Entitlements> = {}): Entitlements => ({
    launched: true,
    plan: { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio' },
    status: 'active',
    subscription: null,
    limits: { active_staff: 5, branches: 1, whatsapp_monthly: 150 },
    usage: { active_staff: 3, branches: 1, whatsapp_this_month: 20 },
    over_limit: { active_staff: false, branches: false },
    features: [],
    ...patch,
});

const apiError = (status: number, body: Record<string, unknown>) => new ApiError(String(body.message ?? ''), status, body);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
});

describe('billing requests', () => {
    test('the overview makes the business current, then reads /api/dashboard/billing', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/me/current-business'
            ? { ok: true }
            : { ok: true, data: { launched: false, plans: [] } }) as never);
        await expect(fetchBillingOverview('biz-1')).resolves.toMatchObject({ launched: false });
        expect(api.mock.calls.map(([endpoint]) => endpoint)).toEqual(['/me/current-business', '/api/dashboard/billing']);
    });

    test('an invoice is asked with the plan and the cycle', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/me/current-business'
            ? { ok: true }
            : { ok: true, data: { invoice: { id: 'inv-1' }, reused: false } }) as never);
        await issueInvoice('biz-1', 'salon', 'year');
        expect(api).toHaveBeenLastCalledWith('/api/dashboard/billing/invoices', expect.objectContaining({
            method: 'POST', body: JSON.stringify({ plan_code: 'salon', billing_cycle: 'year' }),
        }));
    });

    test('an answer without ok is an error', async () => {
        api.mockImplementation(async (endpoint: string) => (endpoint === '/me/current-business' ? { ok: true } : { ok: false, message: 'x' }) as never);
        await expect(fetchBillingOverview('biz-1')).rejects.toBeInstanceOf(ApiError);
    });
});

describe('billing state and money', () => {
    test('before launch the screen says «Тарифы скоро»; after launch the status decides', () => {
        expect(planState({ launched: false, entitlements: ent({ launched: false }) })).toBe('prelaunch');
        expect(planState({ launched: true, entitlements: ent({ status: 'trialing' }) })).toBe('trialing');
        expect(planState({ launched: true, entitlements: ent({ status: null }) })).toBe('free');
    });

    test('tyiyn are shown as som', () => {
        expect(formatTyiyn(99000, tRu)).toBe('990 сом');
        expect(formatTyiyn(249000, tEn)).toBe('2,490 som');
        expect(formatTyiyn(99050, tRu)).toBe('990,5 сом');
    });

    test('days left round up and never go below zero', () => {
        const now = new Date('2026-12-02T10:00:00Z');
        expect(daysUntil('2026-12-03T09:00:00Z', now)).toBe(1);
        expect(daysUntil('2026-12-16T10:00:00Z', now)).toBe(14);
        expect(daysUntil('2026-12-01T10:00:00Z', now)).toBe(0);
        expect(previousDay('2026-03-01')).toBe('2026-02-28');
    });

    test('usage against limits: unlimited, full and over', () => {
        const rows = usageRows(ent({
            limits: { active_staff: 5, branches: 1, whatsapp_monthly: null },
            usage: { active_staff: 6, branches: 1, whatsapp_this_month: 40 },
            over_limit: { active_staff: true, branches: false },
        }));
        expect(rows).toEqual([
            expect.objectContaining({ key: 'active_staff', used: 6, limit: 5, share: 1, over: true }),
            expect.objectContaining({ key: 'branches', used: 1, limit: 1, full: true, over: false }),
            expect.objectContaining({ key: 'whatsapp', used: 40, limit: null, share: 0, over: false }),
        ]);
        expect(isOverLimit(ent({ over_limit: { active_staff: false, branches: true } }))).toBe(true);
        expect(isOverLimit(ent())).toBe(false);
    });

    test('AI usage rows: the effective quotas from the server, none when it does not send them', () => {
        const withAi = ent({
            limits: { active_staff: 5, branches: 1, whatsapp_monthly: 150, assistant_monthly: 100, client_assistant_monthly: 0 },
            usage: { active_staff: 3, branches: 1, whatsapp_this_month: 20, assistant_this_month: 100, client_assistant_this_month: 0 },
        });
        expect(aiUsageRows(withAi)).toEqual([
            expect.objectContaining({ key: 'assistant', used: 100, limit: 100, share: 1, full: true, over: false }),
            expect.objectContaining({ key: 'client_assistant', used: 0, limit: 0, share: 0 }),
        ]);
        expect(usageRows(withAi).map((row) => row.key)).toEqual(['active_staff', 'branches', 'whatsapp', 'assistant', 'client_assistant']);
        expect(aiUsageRows(ent())).toEqual([]);
        expect(aiUsageRows(null)).toEqual([]);
    });

    test('before launch: WhatsApp when the server limits it, then the AI rows; a server without the limit sends null', () => {
        const before = (whatsapp_monthly: number | null) => ent({
            launched: false, status: null,
            limits: { active_staff: null, branches: 1, whatsapp_monthly, assistant_monthly: 50, client_assistant_monthly: 100 },
            usage: { active_staff: 3, branches: 1, whatsapp_this_month: 50, assistant_this_month: 4, client_assistant_this_month: 0 },
            ai_resets_at: '2026-12-31T18:00:00Z',
        });
        expect(prelaunchUsageRows(before(50)).map((row) => row.key)).toEqual(['whatsapp', 'assistant', 'client_assistant']);
        // Used up reads «лимит исчерпан до …», like the AI features (W-010); with messages left there is only the count.
        expect(prelaunchUsageRows(before(50))[0]).toEqual({ key: 'whatsapp', used: 50, limit: 50, share: 1, full: true, over: false, state: 'quota', resetsAt: '2026-12-31T18:00:00Z' });
        expect(prelaunchUsageRows(before(51))[0]).not.toHaveProperty('state');
        expect(prelaunchUsageRows(before(0))[0]).not.toHaveProperty('state');
        expect(prelaunchUsageRows(before(null)).map((row) => row.key)).toEqual(['assistant', 'client_assistant']);
        expect(prelaunchUsageRows(null)).toEqual([]);
    });

    test('AI usage rows carry the server state: refused now is full (also with questions left), off has no share', () => {
        const refused = ent({
            limits: { active_staff: 5, branches: 1, whatsapp_monthly: 150, assistant_monthly: 100, client_assistant_monthly: 200 },
            usage: { active_staff: 3, branches: 1, whatsapp_this_month: 20, assistant_this_month: 4, client_assistant_this_month: 0 },
            ai_state: { assistant: 'cost_cap', client_assistant: 'off' },
            ai_resets_at: '2026-12-31T18:00:00Z',
        });
        expect(aiUsageRows(refused)).toEqual([
            expect.objectContaining({ key: 'assistant', used: 4, limit: 100, share: 1, full: true, state: 'cost_cap', resetsAt: '2026-12-31T18:00:00Z' }),
            expect.objectContaining({ key: 'client_assistant', state: 'off', share: 0 }),
        ]);
        expect(aiUsageRows({ ...refused, ai_state: { assistant: 'ok', client_assistant: 'quota' } })[0]).toEqual(expect.objectContaining({ state: 'ok', share: 0.04, full: false }));
    });

    test('counts carry the thousands separator of the app language', () => {
        expect([formatCount(1500, tRu), formatCount(1500, tKy), formatCount(1500, tEn), formatCount(999, tRu)]).toEqual(['1\u00a0500', '1\u00a0500', '1,500', '999']);
        expect(aiCountText('messages', 3000, tRu)).toBe('3\u00a0000 сообщений');
        expect(aiCountText('questions', 1000, tEn)).toBe('1,000 questions');
    });

    test('trial notes: one per feature whose trial limit is below the plan, none when equal, off or not trialing', () => {
        const salon = { ...plan('salon', 2490, 12), assistant_monthly_quota: 300, client_assistant_monthly_quota: 1000 };
        const trial = (assistant: number, chat: number, status: Entitlements['status'] = 'trialing') => ({
            plans: [salon],
            entitlements: ent({
                status, plan: { code: 'salon', name_ru: 'Команда', name_ky: 'Команда', name_en: 'Team' },
                limits: { active_staff: 12, branches: 3, whatsapp_monthly: 500, assistant_monthly: assistant, client_assistant_monthly: chat },
            }),
        });
        expect(aiTrialNotes(trial(50, 100), tRu)).toEqual([
            { key: 'assistant', text: 'В пробный период ИИ-помощник отвечает на 50 вопросов в месяц, в тарифе — 300 вопросов.' },
            { key: 'client_assistant', text: 'В пробный период чат-запись для клиентов принимает 100 сообщений в месяц, в тарифе — 1\u00a0000 сообщений.' },
        ]);
        expect(aiTrialNotes(trial(300, 100), tRu).map((note) => note.key)).toEqual(['client_assistant']);
        expect(aiTrialNotes(trial(50, 0), tRu).map((note) => note.key)).toEqual(['assistant']);
        expect(aiTrialNotes(trial(50, 100, 'active'), tRu)).toEqual([]);
    });

    test('AI plan lines: counts from the plan with plurals, «не входит» for 0, nothing without the columns', () => {
        const studio = { ...plan('studio', 990, 5), assistant_monthly_quota: 100, client_assistant_monthly_quota: 200 };
        const start = { ...plan('start', 0, 2), assistant_monthly_quota: 10, client_assistant_monthly_quota: 0 };
        expect(aiPlanLines(studio, tRu)).toEqual(['ИИ-помощник: 100 вопросов в месяц', 'Чат-запись для клиентов (сайт и WhatsApp): 200 сообщений в месяц']);
        expect(aiPlanLines(start, tRu)).toEqual(['ИИ-помощник: 10 вопросов в месяц', 'Чат-запись для клиентов (сайт и WhatsApp): не входит']);
        expect(aiPlanLines({ assistant_monthly_quota: 21, client_assistant_monthly_quota: 3 }, tRu))
            .toEqual(['ИИ-помощник: 21 вопрос в месяц', 'Чат-запись для клиентов (сайт и WhatsApp): 3 сообщения в месяц']);
        expect(aiPlanLines({ assistant_monthly_quota: 1, client_assistant_monthly_quota: 0 }, tEn))
            .toEqual(['AI assistant: 1 question per month', 'Chat booking for clients (site and WhatsApp): not included']);
        expect(aiPlanLines(studio, tKy)).toEqual(['ЖИ-жардамчы: айына 100 суроо', 'Кардарлар үчүн чатта жазылуу (сайт жана WhatsApp): айына 200 билдирүү']);
        expect(aiPlanLines(plan('salon', 2490, 12), tRu)).toEqual([]);
    });

    test('plan names come from the catalog, else the built-in names', () => {
        expect(planNameByCode('network', [], tKy)).toBe('Тармак');
        expect(planNameByCode('studio', [{ code: 'studio', name_ru: 'Студия', name_ky: null, name_en: 'Studio' }], tEn)).toBe('Studio');
        expect(planNameByCode('custom', [], tRu)).toBe('custom');
    });
});

describe('the owner\'s choice', () => {
    test('a paid period: same plan renews, cheaper is a next-period downgrade, dearer is an invoice', () => {
        const active = ent();
        expect(planChoice(PLANS[1], active, PLANS)).toBe('current');
        expect(planChoice(PLANS[2], active, PLANS)).toBe('buy');
        expect(planChoice(PLANS[0], active, PLANS)).toBe('free');
        const salon = ent({ plan: { code: 'salon', name_ru: 'Команда', name_ky: null, name_en: null } });
        expect(planChoice(PLANS[1], salon, PLANS)).toBe('downgrade');
    });

    test('trial and free: every paid plan is bought; «Текущий» is Старт on free, none on trial', () => {
        const trial = ent({ status: 'trialing', plan: { code: 'salon', name_ru: 'Команда', name_ky: null, name_en: null } });
        expect(planChoice(PLANS[1], trial, PLANS)).toBe('buy');
        expect(PLANS.some((item) => isCurrentPlan(item, trial))).toBe(false);
        const free = ent({ status: 'free', plan: { code: 'start', name_ru: 'Старт', name_ky: null, name_en: null } });
        expect(PLANS.filter((item) => isCurrentPlan(item, free)).map((item) => item.code)).toEqual(['start']);
    });

    test('the buyer comes first until name, 14-digit ИНН and address are saved', () => {
        const withSub = (buyer: Record<string, string>) => ({ entitlements: ent({ subscription: { buyer } as never }) });
        expect(firstChooseStep(withSub({}))).toBe('buyer');
        expect(firstChooseStep(withSub({ legal_name: 'ИП Асанов', inn: '12345678901234', address: 'Ош, Ленина 1' }))).toBe('offer');
        expect(buyerFormErrors({ legal_name: 'И', inn: '123', address: 'Ош' })).toEqual({
            legal_name: 'billing.buyer.error.legalName', inn: 'billing.buyer.error.inn', address: 'billing.buyer.error.address',
        });
        expect(buyerFormErrors({ legal_name: 'ОсОО Бирге', inn: '01234567890123', address: 'Ош, Курманжан Датка 5' })).toEqual({});
    });
});

describe('invoice and payment report', () => {
    const invoice = { id: 'inv-1', status: 'issued' as const };
    test('the invoice view follows its status and the latest report', () => {
        expect(invoiceView(invoice, [])).toBe('awaiting');
        expect(invoiceView({ ...invoice, has_pending_payment: true }, [])).toBe('review');
        expect(invoiceView(invoice, [
            { invoice_id: 'inv-1', status: 'rejected', reported_at: '2026-12-02T10:00:00Z' },
        ])).toBe('rejected');
        expect(invoiceView(invoice, [
            { invoice_id: 'inv-1', status: 'rejected', reported_at: '2026-12-01T10:00:00Z' },
            { invoice_id: 'inv-1', status: 'pending', reported_at: '2026-12-02T10:00:00Z' },
        ])).toBe('review');
        expect(invoiceView({ ...invoice, status: 'paid' }, [])).toBe('paid');
        expect(invoiceView({ ...invoice, status: 'void' }, [])).toBe('void');
    });

    test('a report needs a past date and an operation number or a receipt', () => {
        const form = { method: 'bank_transfer' as const, paid_on: '2026-12-02', bank_reference: '', payer_name: '', payer_inn: '12' };
        expect(reportFormErrors(form, false, '2026-12-02')).toEqual({ evidence: 'billing.report.error.evidence', payer_inn: 'billing.report.error.payerInn' });
        expect(reportFormErrors({ ...form, payer_inn: '', paid_on: '2026-12-03' }, true, '2026-12-02')).toEqual({ paid_on: 'billing.report.error.dateFuture' });
        expect(reportFormErrors({ ...form, payer_inn: '', bank_reference: 'OP-1' }, false, '2026-12-02')).toEqual({});
        expect(reportPayload({ ...form, bank_reference: ' OP-1 ', payer_inn: '' })).toEqual({
            method: 'bank_transfer', paid_on: '2026-12-02', bank_reference: 'OP-1', payer_name: null, payer_inn: null,
        });
    });

    test('the QR: an https picture first, else a code from the payload', () => {
        const base = { name: null, inn: null, address: null, bank_name: null, bik: null, account: null, phone: null, email: null };
        expect(qrSource({ ...base, qr_image_url: 'https://x/qr.png', qr_payload: 'p' })).toEqual({ kind: 'image', uri: 'https://x/qr.png' });
        expect(qrSource({ ...base, qr_image_url: 'http://x/qr.png', qr_payload: 'p' })).toEqual({ kind: 'payload', value: 'p' });
        expect(qrSource({ ...base, qr_image_url: null, qr_payload: null })).toBeNull();
    });

    test('billing refusals are shown in the app language', () => {
        expect(billingErrorMessage(apiError(409, { error: 'payment_pending', message: 'x' }), 'fallback', tRu)).toBe('Оплата по открытому счёту ещё на проверке.');
        expect(billingErrorMessage(apiError(409, { error: 'offer_outdated' }), 'fallback', tEn)).toBe('The offer has been updated. Read the new version and accept it.');
        expect(billingErrorMessage(apiError(400, { error: 'validation', message: 'Проверьте поле: inn' }), 'fallback', tRu)).toBe('Проверьте поле: inn');
    });
});

describe('limits shown by the staff list and branches', () => {
    const limits = { launched: true, plan_code: 'salon', status: 'active' as const, active_staff: 12, branches: 3, whatsapp_monthly: 500 };
    test('«N из M» masters after launch only, warning over the limit', () => {
        expect(staffLimitLine(limits, 4, tRu)).toEqual({ text: 'Активных мастеров: 4 из 12', over: false });
        expect(staffLimitLine({ ...limits, active_staff: 2 }, 3, tEn)).toEqual({ text: 'More active masters than the plan allows: 3 of 2', over: true });
        expect(staffLimitLine({ ...limits, launched: false }, 4, tRu)).toBeNull();
        expect(staffLimitLine({ ...limits, active_staff: null }, 4, tRu)).toBeNull();
        expect(staffLimitLine(null, 4, tRu)).toBeNull();
    });

    test('the branch notice names the plan after launch', () => {
        expect(branchPlanLimitText(limits, 3, tKy)).toBe('«Команда» тарифинде филиалдардын чеги: 3. Филиал кошуу үчүн тарифти алмаштырыңыз.');
        expect(branchPlanLimitText({ ...limits, launched: false }, 3, tRu)).toBeNull();
    });
});

describe('plan refusals of other screens', () => {
    test('409 plan_limit names the plan, the limit and the next plan', () => {
        const error = apiError(409, {
            error: 'plan_limit', message: 'server text',
            details: { code: 'STAFF_LIMIT_REACHED', active: 5, limit: 5, plan: 'studio', upgrade_to: 'salon' },
        });
        expect(planRefusal(error)).toEqual({ kind: 'staff_limit', limit: 5, plan: 'studio', upgradeTo: 'salon' });
        expect(planErrorMessage(error, tRu)).toBe('Лимит активных мастеров на тарифе «Студия»: 5. Перейдите на тариф «Команда» или отключите мастера.');
        expect(planErrorMessage(apiError(409, { error: 'plan_limit', details: { code: 'STAFF_LIMIT_REACHED', limit: 0, plan: 'network', upgrade_to: null } }), tEn))
            .toBe('Active master limit on Network: 0. Change the plan or deactivate a master.');
    });

    test('403 plan_feature_required names the section and the cheapest plan with it', () => {
        const error = apiError(403, { error: 'plan_feature_required', details: { feature: 'visit_packages', required_plan: 'salon', plan: 'studio' } });
        expect(planErrorMessage(error, tRu)).toBe('Раздел «Пакеты визитов» доступен на тарифе «Команда» и выше.');
        expect(planErrorMessage(error, tKy)).toBe('«Визит пакеттери» бөлүмү «Команда» жана андан жогорку тарифтерде жеткиликтүү.');
        expect(planErrorMessage(apiError(403, { error: 'plan_feature_required', details: {} }), tRu)).toBe('Это действие недоступно на вашем тарифе.');
    });

    test('any other error is not a plan refusal', () => {
        expect(planRefusal(apiError(409, { error: 'conflict' }))).toBeNull();
        expect(planRefusal(new Error('network'))).toBeNull();
        expect(planErrorMessage(null, tRu)).toBeNull();
    });
});
