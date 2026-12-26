import { firstPlanFlowStep, hasBuyerDetails, instructionsFromSeller, planChangeKind, validateBuyer } from './planChoice';
import { RECEIPT_MAX_BYTES, reportPaymentFormData, validateReportPayment, type ReportPaymentValues } from './reportPaymentValidation';

import { yearGiftMonths } from '@/components/billing/PlanCards';
import type { BillingCatalogPlan, BillingEntitlements } from '@/lib/billing/billingTypes';

const plan = (code: string, month: number, year: number): BillingCatalogPlan => ({
    code, name_ru: code, name_ky: code, name_en: code, price_month_som: month, price_year_som: year,
    max_active_staff: 5, max_branches: 1, whatsapp_monthly_quota: 0, features: [], sort: 0,
});
const PLANS = [plan('start', 0, 0), plan('studio', 990, 9900), plan('salon', 2490, 24900), plan('network', 4990, 49900)];

function ent(status: 'trialing' | 'active' | 'past_due' | 'free', planCode: string, buyer: Record<string, string> | null = null): BillingEntitlements {
    return {
        launched: true,
        plan: { code: planCode, name_ru: planCode, name_ky: planCode, name_en: planCode },
        status,
        subscription: {
            plan_code: planCode, status, billing_cycle: status === 'active' ? 'month' : null, trial_ends_at: null, current_period_start: null,
            current_period_end: status === 'active' ? '2027-01-01T00:00:00Z' : null, grace_ends_at: null, pending_plan_code: null,
            cancel_at_period_end: false, price_locked_until: null, promo_code: null, buyer,
        },
        limits: { active_staff: 5, branches: 1, whatsapp_monthly: 150 },
        usage: { active_staff: 1, branches: 1, whatsapp_this_month: 0 },
        over_limit: { active_staff: false, branches: false },
        features: [],
    };
}

const BUYER = { legal_name: 'ИП Асанова', inn: '12345678901234', address: 'Ош, ул. Ленина 1' };

describe('plan choice rules', () => {
    test('the kind of change for the current subscription', () => {
        expect(planChangeKind(PLANS, ent('trialing', 'salon'), 'studio')).toBe('new');
        expect(planChangeKind(PLANS, ent('active', 'salon'), 'salon')).toBe('renewal');
        expect(planChangeKind(PLANS, ent('active', 'studio'), 'salon')).toBe('upgrade');
        expect(planChangeKind(PLANS, ent('past_due', 'salon'), 'studio')).toBe('downgrade');
        expect(planChangeKind(PLANS, ent('active', 'salon'), 'start')).toBe('free');
        expect(planChangeKind(PLANS, null, 'studio')).toBe('new');
    });

    test('the first step: downgrade, buyer details, else the offer', () => {
        expect(firstPlanFlowStep({ plans: PLANS, entitlements: ent('active', 'salon', BUYER) }, 'studio')).toBe('downgrade');
        expect(firstPlanFlowStep({ plans: PLANS, entitlements: ent('free', 'start') }, 'studio')).toBe('buyer');
        expect(firstPlanFlowStep({ plans: PLANS, entitlements: ent('free', 'start', BUYER) }, 'studio')).toBe('offer');
        expect(hasBuyerDetails(ent('free', 'start', { ...BUYER, inn: '123' }))).toBe(false);
    });

    test('buyer form rules match the API', () => {
        expect(validateBuyer({ legal_name: 'ИП А', inn: '12345678901234', address: 'Ош 1, кв' })).toEqual({});
        expect(validateBuyer({ legal_name: 'И', inn: '1234', address: 'Ош' })).toEqual({
            legal_name: 'billing.buyer.error.legalName', inn: 'billing.buyer.error.inn', address: 'billing.buyer.error.address',
        });
    });

    test('year saving and instructions from a seller snapshot', () => {
        expect(yearGiftMonths(plan('studio', 990, 9900))).toBe(2);
        expect(yearGiftMonths(plan('start', 0, 0))).toBe(0);
        expect(instructionsFromSeller({ name: ' Kelchi ', bank_name: '', account: '123' })).toMatchObject({ name: 'Kelchi', bank_name: null, account: '123', qr_payload: null });
    });
});

describe('«Я оплатил» form rules', () => {
    const base: ReportPaymentValues = { method: 'bank_transfer', paid_on: '2026-12-02', bank_reference: 'REF-1', payer_name: '', payer_inn: '' };
    const days = { today: '2026-12-02', issuedOn: '2026-11-30' };

    test('a reference or a receipt is required', () => {
        expect(validateReportPayment(base, null, days)).toEqual({});
        expect(validateReportPayment({ ...base, bank_reference: '' }, null, days)).toEqual({ evidence: 'billing.report.error.evidence' });
        expect(validateReportPayment({ ...base, bank_reference: '' }, { name: 'r.pdf', size: 1000, type: 'application/pdf' }, days)).toEqual({});
    });

    test('dates: not in the future, not before the issue day − 1', () => {
        expect(validateReportPayment({ ...base, paid_on: '2026-12-03' }, null, days).paid_on).toBe('billing.report.error.dateFuture');
        expect(validateReportPayment({ ...base, paid_on: '2026-11-29' }, null, days)).toEqual({});
        expect(validateReportPayment({ ...base, paid_on: '2026-11-28' }, null, days).paid_on).toBe('billing.report.error.dateBeforeInvoice');
        expect(validateReportPayment({ ...base, paid_on: '' }, null, days).paid_on).toBe('billing.report.error.dateRequired');
    });

    test('payer INN and the receipt type and size', () => {
        expect(validateReportPayment({ ...base, payer_inn: '123' }, null, days).payer_inn).toBe('billing.report.error.inn');
        expect(validateReportPayment(base, { name: 'r.gif', size: 10, type: 'image/gif' }, days).receipt).toBe('billing.report.error.receiptType');
        expect(validateReportPayment(base, { name: 'r.png', size: RECEIPT_MAX_BYTES + 1, type: 'image/png' }, days).receipt).toBe('billing.report.error.receiptSize');
        expect(validateReportPayment(base, { name: 'scan.JPG', size: 10, type: '' }, days)).toEqual({});
    });

    test('the multipart body leaves out empty fields', () => {
        const form = reportPaymentFormData({ ...base, payer_name: '  ' }, null);
        expect(form.get('method')).toBe('bank_transfer');
        expect(form.get('bank_reference')).toBe('REF-1');
        expect(form.has('payer_name')).toBe(false);
        expect(form.has('receipt')).toBe(false);
    });
});
