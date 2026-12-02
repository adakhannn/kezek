/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { bishkekDayEnd, PaymentDecisionButtons, somToTyiyn } from './[bizId]/AdminBillingActions';
import { promoBody } from './settings/AdminPromoCodes';
import { settingsPatch, type AdminBillingSettings } from './settings/AdminBillingSettingsClient';
import { planPatch } from './settings/AdminPlansEditor';

import { ru } from '@/app/_components/i18n/dictionaries/ru';
import type { BillingCatalogPlan } from '@/lib/billing/billingTypes';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru: dictionary } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => dictionary[key] ?? fallback ?? key }) };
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
            seller: { name: 'ОсОО Kezek', inn: '0123', address: '', bank_name: '', bik: '', account: '', qr_payload: '', qr_image_url: '', phone: '', email: '' },
            taxMode: 'vat_included' as const, vat: '12', salesTax: '2', effectiveFrom: '2027-01-01', offerVersion: 'v1', offerUrl: '', rulesUrl: '',
            graceDays: '7', trialDays: '14', launchTrialDays: '90', noticeDays: '7',
        };
        expect(settingsPatch(form, current)).toEqual({
            seller: { name: 'ОсОО Kezek', inn: '0123' },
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
});
