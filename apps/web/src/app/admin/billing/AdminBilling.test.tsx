/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { bishkekDayEnd, PaymentDecisionButtons, somToTyiyn } from './[bizId]/AdminBillingActions';
import { promoBody } from './settings/AdminPromoCodes';
import { aiSpendingLine, isDigestStats, settingsPatch, weeklyDigestStatsLine, type AdminBillingSettings } from './settings/AdminBillingSettingsClient';
import { AdminPlansEditor, microToUsd, planPatch, usdToMicro } from './settings/AdminPlansEditor';

import { en, ky } from '@/app/_components/i18n/dictionaries';
import { ru } from '@/app/_components/i18n/dictionaries/ru';
import type { AdminBillingPlan, BillingCatalogPlan } from '@/lib/billing/billingTypes';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    // One stable value, as the real provider memoizes it (the editors read their data again when t changes).
    const value = { locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }), usePathname: () => '/admin/billing' }));

let calls: Array<{ url: string; body: unknown }>;
function mockFetch(status: number, body: unknown) {
    calls = [];
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return { ok: status < 400, status, json: async () => body } as Response;
    }) as unknown as typeof fetch;
}

afterEach(() => { (global as { fetch?: unknown }).fetch = undefined; });

describe('payment decisions', () => {
    test('confirm asks first, then posts the optional KKM number', async () => {
        mockFetch(200, { ok: true, data: { payment_id: 'p1' } });
        const onDone = jest.fn();
        render(<PaymentDecisionButtons paymentId="p1" amountTyiyn={99000} onDone={onDone} />);
        fireEvent.click(screen.getByTestId('confirm-payment-p1'));
        expect(screen.getByText(ru['adminBilling.payment.confirmTitle'])).toBeTruthy();
        expect(calls).toHaveLength(0);
        fireEvent.change(screen.getByLabelText(ru['billing.field.kkm']), { target: { value: 'KKM-7' } });
        await act(async () => { fireEvent.click(screen.getByTestId('admin-billing-dialog-confirm')); });
        await waitFor(() => expect(onDone).toHaveBeenCalledWith(ru['adminBilling.payment.confirmed']));
        expect(calls).toEqual([{ url: '/admin/api/billing/payments/p1/confirm', body: { kkm_receipt_no: 'KKM-7' } }]);
    });

    test('reject needs a reason and shows API errors localized', async () => {
        mockFetch(409, { ok: false, error: 'payment_not_pending', details: { code: 'BILLING_PAYMENT_NOT_PENDING' } });
        const onDone = jest.fn();
        render(<PaymentDecisionButtons paymentId="p2" amountTyiyn={99000} onDone={onDone} />);
        fireEvent.click(screen.getByTestId('reject-payment-p2'));
        await act(async () => { fireEvent.click(screen.getByTestId('admin-billing-dialog-confirm')); });
        expect(screen.getByText(ru['adminBilling.reasonTooShort'])).toBeTruthy();
        expect(calls).toHaveLength(0);
        fireEvent.change(screen.getByLabelText(ru['billing.field.reason']), { target: { value: 'Сумма не пришла' } });
        await act(async () => { fireEvent.click(screen.getByTestId('admin-billing-dialog-confirm')); });
        expect(await screen.findByText(ru['billing.error.paymentNotPending'])).toBeTruthy();
        expect(calls[0]).toEqual({ url: '/admin/api/billing/payments/p2/reject', body: { reason: 'Сумма не пришла' } });
        expect(onDone).not.toHaveBeenCalled();
    });
});

describe('admin form helpers', () => {
    test('som input to tyiyn and Bishkek day ends', () => {
        expect(somToTyiyn('990')).toBe(99000);
        expect(somToTyiyn('990,5')).toBe(99050);
        expect(somToTyiyn('2 490.75')).toBe(249075);
        expect(somToTyiyn('0')).toBeNull();
        expect(somToTyiyn('abc')).toBeNull();
        expect(bishkekDayEnd('2027-01-31')).toBe('2027-01-31T23:59:59+06:00');
        expect(bishkekDayEnd('31.01.2027')).toBeNull();
    });

    test('promo code body: exactly one discount, codes upper-cased', () => {
        expect(promoBody({ code: 'early50', kind: 'percent', value: '50', validUntil: '2027-12-31', maxUses: '', description: '' }))
            .toEqual({ ok: true, body: { code: 'EARLY50', percent: 50, description: null, valid_until: '2027-12-31T23:59:59+06:00' } });
        expect(promoBody({ code: 'FIX', kind: 'fixed', value: '100', validUntil: '', maxUses: '10', description: 'x' }))
            .toEqual({ ok: true, body: { code: 'FIX', fixed_tyiyn: 10000, description: 'x', max_uses: 10 } });
        expect(promoBody({ code: 'a', kind: 'percent', value: '5', validUntil: '', maxUses: '', description: '' })).toEqual({ ok: false, error: 'adminBilling.promo.codeInvalid' });
        expect(promoBody({ code: 'ABC', kind: 'percent', value: '100', validUntil: '', maxUses: '', description: '' })).toEqual({ ok: false, error: 'adminBilling.promo.percentInvalid' });
    });

    test('settings patch: empty seller fields left out, offer version only when changed', () => {
        const current: AdminBillingSettings = {
            launched_at: null, seller: {}, tax_profile: { mode: 'none' }, offer_version: 'v1', offer_url: null, tariff_rules_url: null,
            grace_days: 7, trial_days: 14, launch_trial_days: 90, renewal_notice_days: 7,
        };
        const form = {
            seller: { name: 'ОсОО Kelchi', inn: '0123', address: '', bank_name: '', bik: '', account: '', qr_payload: '', qr_image_url: '', phone: '', email: '' },
            taxMode: 'vat_included' as const, vat: '12', salesTax: '2', effectiveFrom: '2027-01-01', offerVersion: 'v1', offerUrl: '', rulesUrl: '',
            graceDays: '7', trialDays: '14', launchTrialDays: '90', noticeDays: '7',
        };
        expect(settingsPatch(form, current)).toEqual({
            seller: { name: 'ОсОО Kelchi', inn: '0123' },
            tax_profile: { mode: 'vat_included', effective_from: '2027-01-01', vat_percent: 12, sales_tax_percent: 2 },
            offer_url: null, tariff_rules_url: null, grace_days: 7, trial_days: 14, launch_trial_days: 90, renewal_notice_days: 7,
        });
        expect(settingsPatch({ ...form, offerVersion: 'v2' }, current).offer_version).toBe('v2');
    });

    test('plan patch has only the changed fields; empty staff limit means unlimited', () => {
        const plan: BillingCatalogPlan = {
            code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio', price_month_som: 990, price_year_som: 9900,
            max_active_staff: 5, max_branches: 1, whatsapp_monthly_quota: 150, features: ['finance', 'promotions'], sort: 20, is_public: true,
        };
        const draft = {
            name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio', price_month_som: '1090', price_year_som: '9900', max_active_staff: '',
            max_branches: '1', whatsapp_monthly_quota: '150', features: ['promotions', 'finance'], is_public: true, sort: '20',
        };
        expect(planPatch(plan, draft)).toEqual({ price_month_som: 1090, max_active_staff: null });
    });

    test('plan patch: AI quotas as counts, the internal cost caps entered in dollars and sent in micro-USD', () => {
        const plan: AdminBillingPlan = {
            code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio', price_month_som: 990, price_year_som: 9900,
            max_active_staff: 5, max_branches: 1, whatsapp_monthly_quota: 150, assistant_monthly_quota: 100, client_assistant_monthly_quota: 200,
            assistant_monthly_cost_cap_micro_usd: 15_000_000, client_assistant_monthly_cost_cap_micro_usd: 4_000_000,
            features: ['finance'], sort: 20, is_public: true,
        };
        const draft = {
            name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio', price_month_som: '990', price_year_som: '9900', max_active_staff: '5',
            max_branches: '1', whatsapp_monthly_quota: '150', assistant_monthly_quota: '100', client_assistant_monthly_quota: '200',
            assistant_cost_cap_usd: '15', client_assistant_cost_cap_usd: '4', features: ['finance'], is_public: true, sort: '20',
        };
        expect(planPatch(plan, draft)).toEqual({});
        expect(planPatch(plan, { ...draft, assistant_monthly_quota: '150', client_assistant_monthly_quota: '0', assistant_cost_cap_usd: '16.5', client_assistant_cost_cap_usd: '4,25' }))
            .toEqual({ assistant_monthly_quota: 150, client_assistant_monthly_quota: 0, assistant_monthly_cost_cap_micro_usd: 16_500_000, client_assistant_monthly_cost_cap_micro_usd: 4_250_000 });
        expect(microToUsd(2_500_000)).toBe('2.5');
        expect(microToUsd(undefined)).toBe('');
        expect(usdToMicro('')).toBeNaN();
    });

    test('weekly digest month line: counts and model spend in dollars, from the dictionary template', () => {
        const stats = { month: '2026-12', sent: 4, failed: 1, skipped: 2, in_progress: 0, advice_written: 3, cost_micro_usd: 24_000, cap_micro_usd: 5_000_000 };
        expect(isDigestStats(stats)).toBe(true);
        expect(isDigestStats({ month: '2026-12' })).toBe(false);
        expect(isDigestStats(null)).toBe(false);
        const line = weeklyDigestStatsLine(stats, ru['adminBilling.ai.weeklyDigestStats']);
        expect(line).toContain('2026-12');
        expect(line).toContain('$0.024');
        expect(line).toContain('$5');
        expect(line).not.toMatch(/\{[a-zA-Z]+\}/);
    });

    test('the AI bill of the month: every kind of it in dollars and cents, in the three languages', () => {
        const spending = { month: '2026-12-01', client_chat: 1_480_400, home_chat: 0, cabinet: 459_000, weekly_tips: 5_000, total: 1_944_400, alert_from: 10_000_000, told: 0 };
        expect(aiSpendingLine(spending, ru['adminBilling.ai.spending']))
            .toBe('ИИ за 2026-12: потрачено $1.94. Чат записи $1.48, чат на главной $0.00, «Помощник» $0.46, советы недели $0.01.');
        for (const dictionary of [ky, en]) {
            const line = aiSpendingLine(spending, dictionary['adminBilling.ai.spending']);
            for (const part of ['2026-12', '$1.94', '$1.48', '$0.00', '$0.46', '$0.01']) expect(line).toContain(part);
            expect(line).not.toMatch(/[{}]/);
        }
    });

    test('«Запись через WhatsApp» platform switch: sent only when the API has it and it changed', () => {
        const current: AdminBillingSettings = {
            launched_at: null, seller: {}, tax_profile: { mode: 'none' }, offer_version: 'v1', offer_url: null, tariff_rules_url: null,
            grace_days: 7, trial_days: 14, launch_trial_days: 90, renewal_notice_days: 7, whatsapp_assistant_enabled: false,
        };
        const form = {
            seller: { name: '', inn: '', address: '', bank_name: '', bik: '', account: '', qr_payload: '', qr_image_url: '', phone: '', email: '' },
            taxMode: 'none' as const, vat: '', salesTax: '', effectiveFrom: '2027-01-01', offerVersion: 'v1', offerUrl: '', rulesUrl: '',
            graceDays: '7', trialDays: '14', launchTrialDays: '90', noticeDays: '7', ai: {} as never,
        };
        expect(settingsPatch({ ...form, whatsapp: true }, current).whatsapp_assistant_enabled).toBe(true);
        expect('whatsapp_assistant_enabled' in settingsPatch({ ...form, whatsapp: false }, current)).toBe(false);
        // A database without 20261231130000 returns no switch: nothing is sent.
        // Telegram: its own key, and none at all on a database without the column (the save would be refused there).
        expect(settingsPatch({ ...form, telegram: true }, { ...current, telegram_assistant_enabled: false })).toMatchObject({ telegram_assistant_enabled: true });
        expect('telegram_assistant_enabled' in settingsPatch({ ...form, telegram: true }, current)).toBe(false);
        const { whatsapp_assistant_enabled: _omit, ...older } = current;
        expect('whatsapp_assistant_enabled' in settingsPatch({ ...form, whatsapp: true }, older)).toBe(false);
    });

    test('settings patch: WhatsApp before launch, the AI values and the alarm only when changed, money in micro-USD', () => {
        const current: AdminBillingSettings = {
            launched_at: null, seller: {}, tax_profile: { mode: 'none' }, offer_version: 'v1', offer_url: null, tariff_rules_url: null,
            grace_days: 7, trial_days: 14, launch_trial_days: 90, renewal_notice_days: 7,
            assistant_prelaunch_quota: 50, assistant_trial_quota: 50, client_assistant_prelaunch_quota: 100, client_assistant_trial_quota: 100,
            assistant_prelaunch_cost_cap_micro_usd: 7_000_000, assistant_trial_cost_cap_micro_usd: 7_000_000,
            client_assistant_prelaunch_cost_cap_micro_usd: 3_000_000, client_assistant_trial_cost_cap_micro_usd: 3_000_000,
            whatsapp_prelaunch_quota: 50, ai_alert_micro_usd: 10_000_000,
        };
        const ai = {
            whatsapp_prelaunch_quota: '50', ai_alert_micro_usd: '10', weekly_digest_monthly_cost_cap_micro_usd: '',
            assistant_prelaunch_quota: '50', assistant_trial_quota: '40', client_assistant_prelaunch_quota: '100', client_assistant_trial_quota: '100',
            assistant_prelaunch_cost_cap_micro_usd: '7', assistant_trial_cost_cap_micro_usd: '7', client_assistant_prelaunch_cost_cap_micro_usd: '3.5',
            client_assistant_trial_cost_cap_micro_usd: '3',
        };
        const form = {
            seller: { name: '', inn: '', address: '', bank_name: '', bik: '', account: '', qr_payload: '', qr_image_url: '', phone: '', email: '' },
            taxMode: 'none' as const, vat: '', salesTax: '', effectiveFrom: '2027-01-01', offerVersion: 'v1', offerUrl: '', rulesUrl: '',
            graceDays: '7', trialDays: '14', launchTrialDays: '90', noticeDays: '7', ai,
        };
        const patch = settingsPatch(form, current);
        expect(patch.assistant_trial_quota).toBe(40);
        expect(patch.client_assistant_prelaunch_cost_cap_micro_usd).toBe(3_500_000);
        expect(Object.keys(patch).filter(key => key.includes('assistant'))).toEqual(['assistant_trial_quota', 'client_assistant_prelaunch_cost_cap_micro_usd']);
        for (const key of ['whatsapp_prelaunch_quota', 'ai_alert_micro_usd', 'weekly_digest_monthly_cost_cap_micro_usd']) expect(patch).not.toHaveProperty(key);
        expect(settingsPatch({ ...form, ai: { ...ai, whatsapp_prelaunch_quota: '80', ai_alert_micro_usd: '0' } }, current)).toMatchObject({ whatsapp_prelaunch_quota: 80, ai_alert_micro_usd: 0 });
        // A database without 20261231920000 sends neither: the form saves the rest.
        const { whatsapp_prelaunch_quota: _quota, ai_alert_micro_usd: _alert, ...older } = current;
        const olderPatch = settingsPatch({ ...form, ai: { ...ai, whatsapp_prelaunch_quota: '80', ai_alert_micro_usd: '1' } }, older);
        expect(olderPatch).not.toHaveProperty('whatsapp_prelaunch_quota');
        expect(olderPatch).not.toHaveProperty('ai_alert_micro_usd');
    });
});

describe('plan catalog editor', () => {
    test('shows the AI quotas and the internal cost caps of a plan and saves the changed fields', async () => {
        const studio = {
            code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio', price_month_som: 990, price_year_som: 9900,
            max_active_staff: 5, max_branches: 1, whatsapp_monthly_quota: 150, assistant_monthly_quota: 100, client_assistant_monthly_quota: 200,
            assistant_monthly_cost_cap_micro_usd: 15_000_000, client_assistant_monthly_cost_cap_micro_usd: 4_000_000,
            features: ['finance'], sort: 20, is_public: true,
        };
        // GET answers the catalog, PUT the saved plan.
        const puts: unknown[] = [];
        global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
            if (init?.method === 'PUT') {
                puts.push(JSON.parse(String(init.body)));
                return { ok: true, status: 200, json: async () => ({ ok: true, data: { plan: { ...studio, assistant_monthly_quota: 150 } } }) } as Response;
            }
            return { ok: true, status: 200, json: async () => ({ ok: true, data: { plans: [studio] } }) } as Response;
        }) as unknown as typeof fetch;
        render(<AdminPlansEditor onSaved={jest.fn()} />);
        const quota = await screen.findByLabelText(ru['adminBilling.plans.assistantQuota']);
        expect((quota as HTMLInputElement).value).toBe('100');
        expect((screen.getByLabelText(ru['adminBilling.plans.clientChatQuota']) as HTMLInputElement).value).toBe('200');
        expect((screen.getByLabelText(ru['adminBilling.plans.assistantCap']) as HTMLInputElement).value).toBe('15');
        expect((screen.getByLabelText(ru['adminBilling.plans.clientChatCap']) as HTMLInputElement).value).toBe('4');
        expect(screen.getAllByText(ru['adminBilling.plans.capHint'])).toHaveLength(2);
        expect(ru['adminBilling.plans.capHint']).toMatch(/0 выключает функцию.*не входит/);

        fireEvent.change(quota, { target: { value: '150' } });
        fireEvent.change(screen.getByLabelText(ru['adminBilling.plans.clientChatCap']), { target: { value: '5' } });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: ru['adminBilling.save'] })); });
        await waitFor(() => expect(puts).toHaveLength(1));
        expect(puts[0]).toEqual({ code: 'studio', patch: { assistant_monthly_quota: 150, client_assistant_monthly_cost_cap_micro_usd: 5_000_000 } });
    });
});
