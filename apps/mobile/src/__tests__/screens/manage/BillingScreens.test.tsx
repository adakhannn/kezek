import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../../lib/api';
import ManageBillingChooseScreen from '../../../screens/manage/billing/ManageBillingChooseScreen';
import ManageBillingInvoiceScreen from '../../../screens/manage/billing/ManageBillingInvoiceScreen';
import ManageBillingReportScreen from '../../../screens/manage/billing/ManageBillingReportScreen';
import ManageBillingScreen from '../../../screens/manage/billing/ManageBillingScreen';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import { manageMenuFor } from '../../../screens/manage/manageMenu';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));

const mockNavigate = jest.fn();
const mockReplace = jest.fn();
const mockGoBack = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, replace: mockReplace, goBack: mockGoBack }),
    useRoute: () => ({ params: mockParams }),
}));
const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

/** The text of an element and its children. */
type Node = { children: (Node | string)[] };
const textOf = (node: Node): string => node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const BASE = { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek' };

const PLANS = [
    { code: 'start', name_ru: 'Старт', name_ky: 'Старт', name_en: 'Start', price_month_som: 0, price_year_som: 0, max_active_staff: 2, max_branches: 1, whatsapp_monthly_quota: 0, assistant_monthly_quota: 10, client_assistant_monthly_quota: 0, features: [], sort: 10 },
    { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio', price_month_som: 990, price_year_som: 9900, max_active_staff: 5, max_branches: 1, whatsapp_monthly_quota: 150, assistant_monthly_quota: 100, client_assistant_monthly_quota: 200, features: ['finance', 'promotions', 'analytics_full'], sort: 20 },
    { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon', price_month_som: 2490, price_year_som: 24900, max_active_staff: 12, max_branches: 3, whatsapp_monthly_quota: 500, assistant_monthly_quota: 300, client_assistant_monthly_quota: 1000, features: ['finance', 'promotions', 'analytics_full', 'visit_packages', 'branch_analytics'], sort: 30 },
];

function overview(patch: Record<string, unknown> = {}, entPatch: Record<string, unknown> = {}) {
    return {
        launched: true,
        role: 'owner',
        can_manage: true,
        can_cancel_renewal: true,
        can_report_payment: true,
        entitlements: {
            launched: true,
            plan: { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio' },
            status: 'active',
            subscription: {
                plan_code: 'studio', status: 'active', billing_cycle: 'month', trial_ends_at: null,
                current_period_start: '2026-11-20T06:00:00Z', current_period_end: '2026-12-20T06:00:00Z',
                grace_ends_at: null, pending_plan_code: null, cancel_at_period_end: false, price_locked_until: null,
                promo_code: null, buyer: { legal_name: 'ИП Асанов', inn: '12345678901234', address: 'Ош, Ленина 1' },
            },
            limits: { active_staff: 5, branches: 1, whatsapp_monthly: 150, assistant_monthly: 100, client_assistant_monthly: 200 },
            usage: { active_staff: 6, branches: 1, whatsapp_this_month: 12, assistant_this_month: 7, client_assistant_this_month: 31 },
            over_limit: { active_staff: true, branches: false },
            features: ['finance', 'promotions', 'analytics_full'],
            ...entPatch,
        },
        plans: PLANS,
        offer: { version: 'v1', url: 'https://kelchi.kg/offer', tariff_rules_url: 'https://kelchi.kg/tariff-rules', accepted: false, accepted_at: null, accepted_by_me: false },
        tax_profile: { mode: 'none', vat_percent: null, sales_tax_percent: null },
        terms: { grace_days: 7, trial_days: 14, renewal_notice_days: 7, refund_days: 14 },
        open_invoices: [],
        invoices: [],
        payments: [],
        payment_instructions: null,
        ...patch,
    };
}

type Handler = (endpoint: string, options?: RequestInit) => unknown;
function mockApi(handler: Handler) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        if (endpoint === '/me/current-business') return { ok: true } as never;
        return handler(endpoint, options) as never;
    });
}

const renderScreen = (Screen: React.ComponentType) => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <Screen />
    </QueryClientProvider>,
);

jest.setTimeout(20000);

beforeEach(() => {
    jest.clearAllMocks();
    resetCurrentBusiness();
    mockParams = { ...BASE };
    mockConfirm.mockResolvedValue(true);
});

describe('«Тариф» in the business menu', () => {
    test('owner and admin see it', () => {
        for (const role of ['owner', 'admin'] as const) {
            expect(manageMenuFor(role).find((item) => item.key === 'billing')).toMatchObject({ route: 'ManageBilling', label: 'billing.menu' });
        }
    });
});

describe('the plan screen', () => {
    test('before launch: «Тарифы скоро», the plans, no choice', async () => {
        mockApi(() => ({ ok: true, data: overview({ launched: false }, { launched: false, status: null, subscription: null }) }));
        renderScreen(ManageBillingScreen);
        expect(await screen.findByText('Тарифы скоро', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('billing-plan-salon')).toBeTruthy();
        expect(screen.queryByTestId('billing-plan-salon-action')).toBeNull();
        expect(screen.queryByTestId('billing-current')).toBeNull();
    });

    test('before launch: the limits in force (the prelaunch values from the server), WhatsApp with whom it touches, and the plans\' AI lines', async () => {
        mockApi(() => ({ ok: true, data: overview({ launched: false }, {
            launched: false, status: null, subscription: null,
            limits: { active_staff: null, branches: 1, whatsapp_monthly: 50, assistant_monthly: 50, client_assistant_monthly: 100 },
            usage: { active_staff: 3, branches: 1, whatsapp_this_month: 7, assistant_this_month: 4, client_assistant_this_month: 0 },
        }) }));
        renderScreen(ManageBillingScreen);
        expect(await screen.findByText('Лимиты до запуска тарифов', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByLabelText('WhatsApp в этом месяце: 7 из 50')).toBeTruthy();
        expect(textOf(screen.getByTestId('billing-usage-whatsapp-note'))).toMatch(/^В WhatsApp пишем клиенту, который подтвердил там номер, если у него нет ни приложения, ни Telegram/);
        expect(screen.getByLabelText('Вопросы ИИ-помощнику в этом месяце: 4 из 50')).toBeTruthy();
        expect(screen.getByLabelText('Сообщения чат-записи для клиентов в этом месяце: 0 из 100')).toBeTruthy();
        expect(screen.queryByLabelText(/Активные мастера/)).toBeNull();
        expect(textOf(screen.getByTestId('billing-plan-start'))).toMatch('ИИ-помощник: 10 вопросов в месяцЧат-запись для клиентов (сайт и WhatsApp): не входит');
        expect(textOf(screen.getByTestId('billing-plan-salon'))).toMatch('ИИ-помощник: 300 вопросов в месяцЧат-запись для клиентов (сайт и WhatsApp): 1\u00a0000 сообщений в месяц');
        expect(screen.getByTestId('billing-plans-ai-note')).toBeTruthy();
        // «Итоги недели на почту» is in every plan, Start included.
        for (const code of ['start', 'studio', 'salon']) {
            expect(textOf(screen.getByTestId(`billing-plan-${code}-weekly-digest`))).toBe('Итоги недели на почту: входит (состав зависит от тарифа)');
        }
    });

    test('WhatsApp messages of the month that are used up read «лимит исчерпан до …» (W-010)', async () => {
        mockApi(() => ({ ok: true, data: overview({ launched: false }, {
            launched: false, status: null, subscription: null,
            limits: { active_staff: null, branches: 1, whatsapp_monthly: 50 },
            usage: { active_staff: 3, branches: 1, whatsapp_this_month: 50 },
            ai_resets_at: '2026-12-31T18:00:00Z',
        }) }));
        renderScreen(ManageBillingScreen);
        expect(await screen.findByLabelText('WhatsApp в этом месяце: лимит исчерпан до 1 января 2027', undefined, { timeout: 5000 })).toBeTruthy();
        expect(textOf(screen.getByTestId('billing-usage-whatsapp-note'))).toContain('Когда сообщения за месяц кончатся, мы вам напишем');
    });

    test('a paid plan: status, period end, usage over the limit, renewal and choices', async () => {
        mockApi(() => ({ ok: true, data: overview() }));
        renderScreen(ManageBillingScreen);
        expect(await screen.findByTestId('billing-current', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Оплачен до 20 декабря 2026')).toBeTruthy();
        expect(screen.getByText('Превышен лимит тарифа')).toBeTruthy();
        expect(screen.getByLabelText('Активные мастера: 6 из 5')).toBeTruthy();
        expect(screen.getByLabelText('WhatsApp в этом месяце: 12 из 150')).toBeTruthy();
        expect(screen.getByLabelText('Вопросы ИИ-помощнику в этом месяце: 7 из 100')).toBeTruthy();
        expect(screen.getByLabelText('Сообщения чат-записи для клиентов в этом месяце: 31 из 200')).toBeTruthy();
        expect(screen.queryByTestId('billing-usage-ai-note-assistant')).toBeNull();
        expect(screen.getByText(/^В приложении, Telegram и по e-mail уведомления клиентам не ограничены/)).toBeTruthy();
        expect(screen.queryByTestId('billing-usage-whatsapp-note')).toBeNull();
        expect(textOf(screen.getByTestId('billing-plan-studio'))).toMatch('ИИ-помощник: 100 вопросов в месяц');
        // Studio is current: «Продлить»; Salon is dearer: «Выбрать»; Start is free: no button.
        expect(textOf(screen.getByTestId('billing-plan-studio-action'))).toMatch('Продлить');
        expect(textOf(screen.getByTestId('billing-plan-salon-action'))).toMatch('Выбрать');
        expect(screen.queryByTestId('billing-plan-start-action')).toBeNull();

        fireEvent.press(screen.getByText('Год'));
        expect(screen.getByText('24 900 сом в год')).toBeTruthy();
        fireEvent.press(screen.getByTestId('billing-plan-salon-action'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBillingChoose', { ...BASE, planCode: 'salon', cycle: 'year' });
    });

    test('over the limit the owner ticks who keeps online booking, at most the limit', async () => {
        const online = overview({ online_staff: { limit: 2, staff: [
            { id: 's1', full_name: 'Айбек', pinned: false, online: true },
            { id: 's2', full_name: 'Бакыт', pinned: false, online: true },
            { id: 's3', full_name: 'Чолпон', pinned: false, online: false },
        ] } });
        mockApi((endpoint) => {
            if (endpoint === '/api/dashboard/billing') return { ok: true, data: online };
            if (endpoint === '/api/dashboard/billing/online-staff') return { ok: true, data: { hidden: ['s1'] } };
            return { ok: true, data: {} };
        });
        renderScreen(ManageBillingScreen);

        expect(await screen.findByTestId('billing-online-staff', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText('Выбрано 2 из 2')).toBeTruthy();
        fireEvent.press(screen.getByTestId('online-staff-s1'));
        expect(screen.getByText('Выбрано 1 из 2')).toBeTruthy();
        fireEvent.press(screen.getByTestId('online-staff-s3'));
        fireEvent.press(screen.getByTestId('online-staff-save'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/billing/online-staff', expect.objectContaining({
            body: JSON.stringify({ staff_ids: ['s2', 's3'] }),
        })));
    });

    test('the owner cancels the renewal after confirming', async () => {
        mockApi((endpoint) => (endpoint === '/api/dashboard/billing' ? { ok: true, data: overview() } : { ok: true, data: { entitlements: {} } }));
        renderScreen(ManageBillingScreen);
        fireEvent.press(await screen.findByTestId('billing-renewal-toggle', undefined, { timeout: 5000 }));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/billing/cancel-renewal', expect.objectContaining({ method: 'POST' })));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Отменить продление?' }));
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Продление отменено', 'success'));
    });

    test('a cheaper plan during a paid period is a downgrade from the next period', async () => {
        const salon = { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon' };
        mockApi((endpoint) => (endpoint === '/api/dashboard/billing'
            ? { ok: true, data: overview({}, { plan: salon, over_limit: { active_staff: false, branches: false } }) }
            : { ok: true, data: { entitlements: {} } }));
        renderScreen(ManageBillingScreen);
        const action = await screen.findByTestId('billing-plan-studio-action', undefined, { timeout: 5000 });
        expect(textOf(action)).toMatch('Перейти со следующего периода');
        fireEvent.press(action);
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/billing/downgrade', expect.objectContaining({ body: JSON.stringify({ plan_code: 'studio' }) })));
    });

    test('a manager sees the plan and the trial, without choosing', async () => {
        mockApi(() => ({
            ok: true,
            data: overview({ role: 'manager', can_manage: false, can_cancel_renewal: false }, {
                status: 'trialing',
                plan: { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon' },
                subscription: { ...overview().entitlements.subscription, status: 'trialing', trial_ends_at: new Date(Date.now() + 3 * 86_400_000 - 60_000).toISOString() },
                over_limit: { active_staff: false, branches: false },
                limits: { active_staff: 12, branches: 3, whatsapp_monthly: 500, assistant_monthly: 50, client_assistant_monthly: 100 },
            }),
        }));
        renderScreen(ManageBillingScreen);
        expect(await screen.findByText('Пробный период', undefined, { timeout: 5000 })).toBeTruthy();
        // The trial bound, not Salon's 300 / 1000, with a note per feature why.
        expect(screen.getByLabelText('Вопросы ИИ-помощнику в этом месяце: 7 из 50')).toBeTruthy();
        expect(textOf(screen.getByTestId('billing-usage-ai-note-assistant'))).toBe('В пробный период ИИ-помощник отвечает на 50 вопросов в месяц, в тарифе — 300 вопросов.');
        expect(textOf(screen.getByTestId('billing-usage-ai-note-client_assistant')))
            .toBe('В пробный период чат-запись для клиентов принимает 100 сообщений в месяц, в тарифе — 1\u00a0000 сообщений.');
        expect(textOf(screen.getByTestId('billing-current-line'))).toMatch(/^Осталось 3 дня · до /);
        expect(screen.getByText('Тариф выбирает и оплачивает владелец бизнеса.')).toBeTruthy();
        expect(screen.queryByTestId('billing-plan-salon-action')).toBeNull();
        expect(screen.queryByTestId('billing-renewal-toggle')).toBeNull();
    });

    test('a feature that refuses now reads «лимит исчерпан до …» even with questions left; an off one reads «не входит»; trial equal to the plan has no note', async () => {
        mockApi(() => ({
            ok: true,
            data: overview({}, {
                status: 'trialing',
                plan: { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon' },
                over_limit: { active_staff: false, branches: false },
                limits: { active_staff: 12, branches: 3, whatsapp_monthly: 500, assistant_monthly: 300, client_assistant_monthly: 0 },
                usage: { active_staff: 2, branches: 1, whatsapp_this_month: 0, assistant_this_month: 7, client_assistant_this_month: 0 },
                ai_state: { assistant: 'cost_cap', client_assistant: 'off' },
                ai_resets_at: '2026-12-31T18:00:00Z',
            }),
        }));
        renderScreen(ManageBillingScreen);
        expect(await screen.findByLabelText('Вопросы ИИ-помощнику в этом месяце: лимит исчерпан до 1 января 2027', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByLabelText('Сообщения чат-записи для клиентов в этом месяце: не входит')).toBeTruthy();
        expect(screen.queryByTestId('billing-usage-ai-note-assistant')).toBeNull();
        expect(screen.queryByTestId('billing-usage-ai-note-client_assistant')).toBeNull();
    });

    test('a failed read is an error with retry', async () => {
        mockApi(() => { throw Object.assign(new Error('boom'), { status: 500 }); });
        renderScreen(ManageBillingScreen);
        expect(await screen.findByText('Не удалось загрузить тариф', undefined, { timeout: 5000 })).toBeTruthy();
    });
});

describe('choosing a plan', () => {
    test('buyer details first, then the unchecked offer, then the invoice', async () => {
        mockParams = { ...BASE, planCode: 'salon', cycle: 'month' };
        const empty = overview({}, { status: 'free', plan: { code: 'start', name_ru: 'Старт', name_ky: null, name_en: null }, subscription: { ...overview().entitlements.subscription, status: 'free', buyer: {} } });
        mockApi((endpoint) => {
            if (endpoint === '/api/dashboard/billing') return { ok: true, data: empty };
            if (endpoint === '/api/dashboard/billing/buyer') return { ok: true, data: { buyer: {} } };
            if (endpoint === '/api/dashboard/billing/accept-offer') return { ok: true, data: { offer_version: 'v1', accepted_at: '2026-12-02T06:00:00Z' } };
            if (endpoint === '/api/dashboard/billing/invoices') return { ok: true, data: { invoice: { id: 'inv-9' }, reused: false } };
            return { ok: true, data: {} };
        });
        renderScreen(ManageBillingChooseScreen);

        fireEvent.press(await screen.findByTestId('billing-buyer-next', undefined, { timeout: 5000 }));
        expect(screen.getByText('ИНН — 14 цифр')).toBeTruthy();
        expect(api).not.toHaveBeenCalledWith('/api/dashboard/billing/buyer', expect.anything());

        fireEvent.changeText(screen.getByTestId('billing-buyer-name'), 'ИП Асанов');
        fireEvent.changeText(screen.getByTestId('billing-buyer-inn'), '1234-5678-9012-34');
        fireEvent.changeText(screen.getByTestId('billing-buyer-address'), 'Ош, Ленина 1');
        fireEvent.press(screen.getByTestId('billing-buyer-next'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/dashboard/billing/buyer', expect.objectContaining({
            body: JSON.stringify({ legal_name: 'ИП Асанов', inn: '12345678901234', address: 'Ош, Ленина 1' }),
        })));

        expect(await screen.findByTestId('billing-choose-terms')).toBeTruthy();
        expect(textOf(screen.getByTestId('billing-terms-price'))).toMatch(/2\s490 сом/);
        // The same limits as the website's plan choice: masters, branches, WhatsApp and both AI features.
        expect(screen.getByText('Активные мастера: 12. Филиалы: 3. WhatsApp-уведомления в месяц: 500.')).toBeTruthy();
        expect(screen.getByText('ИИ-помощник: 300 вопросов в месяц')).toBeTruthy();
        expect(screen.getByText('Чат-запись для клиентов (сайт и WhatsApp): 1\u00a0000 сообщений в месяц')).toBeTruthy();
        expect(screen.getByTestId('billing-choose-weekly-digest')).toBeTruthy();
        expect(screen.getByText('Итоги недели на почту: входит (состав зависит от тарифа)')).toBeTruthy();
        expect(screen.getByText('НДС не облагается')).toBeTruthy();
        expect(screen.getByText(/ещё 7 дней всё работает/)).toBeTruthy();
        expect(screen.getByText(/в течение 14 дней после первой оплаты/)).toBeTruthy();

        // The box starts unchecked: no invoice without it.
        fireEvent.press(screen.getByTestId('billing-issue'));
        expect(api).not.toHaveBeenCalledWith('/api/dashboard/billing/invoices', expect.anything());

        fireEvent.press(screen.getByTestId('billing-offer-checkbox'));
        fireEvent.press(screen.getByTestId('billing-issue'));
        await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('ManageBillingInvoice', { ...BASE, invoiceId: 'inv-9' }));
        expect(api).toHaveBeenCalledWith('/api/dashboard/billing/accept-offer', expect.objectContaining({ body: JSON.stringify({ offer_version: 'v1' }) }));
        expect(api).toHaveBeenCalledWith('/api/dashboard/billing/invoices', expect.objectContaining({ body: JSON.stringify({ plan_code: 'salon', billing_cycle: 'month' }) }));
    });

    test('during the trial: the carried days, and a plan smaller than the business is named before the invoice', async () => {
        mockParams = { ...BASE, planCode: 'studio', cycle: 'month' };
        const trialEnd = new Date(Date.now() + 40.5 * 86_400_000).toISOString();
        const trial = overview({}, {
            status: 'trialing',
            plan: { code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Salon' },
            subscription: { ...overview().entitlements.subscription, status: 'trialing', plan_code: 'salon', trial_ends_at: trialEnd, current_period_end: null },
            usage: { active_staff: 6, branches: 2, whatsapp_this_month: 0 },
            over_limit: { active_staff: false, branches: false },
        });
        mockApi((endpoint) => (endpoint === '/api/dashboard/billing' ? { ok: true, data: trial } : { ok: true, data: {} }));
        renderScreen(ManageBillingChooseScreen);

        expect(textOf(await screen.findByTestId('billing-terms-trial-carry', undefined, { timeout: 5000 }))).toMatch(/40 дней пробного периода/);
        expect(textOf(screen.getByTestId('billing-terms-staff-over'))).toMatch(/до 5 активных мастеров, а у вас 6/);
        expect(textOf(screen.getByTestId('billing-terms-branches-over'))).toMatch(/до 1 филиалов, а у вас 2/);
    });
});

const INVOICE = {
    id: 'inv-1', number: 'KZ-2026-000001', plan_code: 'studio', billing_cycle: 'month', period_kind: 'new',
    period_start: null, period_end: null, price_tyiyn: 99000, discount_tyiyn: 0, total_tyiyn: 99000,
    tax_line: { mode: 'none' }, promo_code: null, status: 'issued', issued_at: '2026-12-02T06:00:00Z',
    due_at: '2026-12-09T06:00:00Z', paid_at: null, void_reason: null,
};
const INSTRUCTIONS = {
    name: 'ОсОО Кезек', inn: '01234567890123', address: 'Ош', bank_name: 'Банк', bik: '123001', account: '1234567890',
    qr_payload: 'https://pay.example/qr?id=1', qr_image_url: null, phone: null, email: null,
};

describe('the invoice', () => {
    test('amount, seller details, QR from text, purpose and «Я оплатил»', async () => {
        mockParams = { ...BASE, invoiceId: 'inv-1' };
        mockApi(() => ({ ok: true, data: { invoice: INVOICE, plan: { code: 'studio', name_ru: 'Студия', name_ky: null, name_en: null }, payments: [], payment_instructions: INSTRUCTIONS } }));
        renderScreen(ManageBillingInvoiceScreen);
        expect(textOf(await screen.findByTestId('billing-invoice-amount', undefined, { timeout: 5000 }))).toMatch('990 сом');
        expect(textOf(screen.getByTestId('billing-invoice-status'))).toMatch('Ждёт оплаты');
        expect(screen.getByLabelText('Получатель: ОсОО Кезек')).toBeTruthy();
        expect(screen.getByTestId('billing-pay-qr')).toBeTruthy();
        expect(textOf(screen.getByTestId('billing-pay-purpose'))).toMatch('Оплата по счёту KZ-2026-000001 за подписку Kelchi');
        fireEvent.press(screen.getByTestId('billing-report-open'));
        expect(mockNavigate).toHaveBeenCalledWith('ManageBillingReport', { ...BASE, invoiceId: 'inv-1' });
    });

    test('a report under review hides «Я оплатил»; a rejected one shows the reason', async () => {
        mockParams = { ...BASE, invoiceId: 'inv-1' };
        const payment = { id: 'p1', invoice_id: 'inv-1', method: 'bank_transfer', amount_tyiyn: 99000, paid_on: '2026-12-02', bank_reference: 'OP-1', payer_name: null, reject_reason: null, reported_at: '2026-12-02T07:00:00Z', confirmed_at: null, rejected_at: null, has_receipt: false };
        mockApi(() => ({ ok: true, data: { invoice: INVOICE, plan: null, payments: [{ ...payment, status: 'pending' }], payment_instructions: INSTRUCTIONS } }));
        const view = renderScreen(ManageBillingInvoiceScreen);
        expect(await screen.findByText('Проверяем оплату. Тариф включится после подтверждения.', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('billing-report-open')).toBeNull();
        view.unmount();

        mockApi(() => ({ ok: true, data: { invoice: INVOICE, plan: null, payments: [{ ...payment, status: 'rejected', reject_reason: 'сумма не совпадает' }], payment_instructions: INSTRUCTIONS } }));
        renderScreen(ManageBillingInvoiceScreen);
        expect(await screen.findByText(/Оплата отклонена: сумма не совпадает/, undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByTestId('billing-report-open')).toBeTruthy();
    });

    test('«Я оплатил» needs an operation number or a receipt, then sends JSON', async () => {
        mockParams = { ...BASE, invoiceId: 'inv-1' };
        mockApi((endpoint) => (endpoint.endsWith('/report-payment')
            ? { ok: true, data: { payment: { id: 'p1' } } }
            : { ok: true, data: { invoice: INVOICE, plan: null, payments: [], payment_instructions: INSTRUCTIONS } }));
        renderScreen(ManageBillingReportScreen);
        fireEvent.press(await screen.findByTestId('billing-report-submit', undefined, { timeout: 5000 }));
        expect(textOf(screen.getByTestId('billing-report-evidence-error'))).toMatch('Укажите номер операции или приложите чек');

        fireEvent.changeText(screen.getByTestId('billing-report-reference'), 'OP-77');
        fireEvent.press(screen.getByTestId('billing-report-method-qr'));
        fireEvent.press(screen.getByTestId('billing-report-submit'));
        await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
        const call = api.mock.calls.find(([endpoint]) => endpoint === '/api/dashboard/billing/invoices/inv-1/report-payment');
        expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ method: 'qr', bank_reference: 'OP-77', payer_inn: null });
        expect(mockShowToast).toHaveBeenCalledWith('Оплата отправлена на проверку', 'success');
    });
});
