import { ru } from '@/app/_components/i18n/dictionaries/ru';
import { billingErrorMessage, billingFieldLabel, billingRequest, readBillingFailure } from '@/lib/billing/billingClient';

const t = (key: string, fallback?: string) => ru[key] ?? fallback ?? key;

describe('readBillingFailure', () => {
    test('reads error, details.code and the server message', () => {
        const failure = readBillingFailure(409, { ok: false, error: 'billing_unavailable', message: 'x', details: { code: 'BILLING_SELLER_MISSING' } });
        expect(failure).toEqual({ ok: false, status: 409, error: 'billing_unavailable', code: 'BILLING_SELLER_MISSING', message: 'x', details: { code: 'BILLING_SELLER_MISSING' } });
    });

    test('falls back to the status when the body has no error', () => {
        expect(readBillingFailure(429, null).error).toBe('rate_limited');
        expect(readBillingFailure(401, {}).error).toBe('auth');
        expect(readBillingFailure(403, {}).error).toBe('forbidden');
        expect(readBillingFailure(500, 'oops').error).toBe('internal');
    });
});

describe('billingErrorMessage', () => {
    const msg = (error: string, details: Record<string, unknown> | null = null, status = 409) =>
        billingErrorMessage({ error, code: typeof details?.code === 'string' ? details.code : null, message: null, details, status }, t);

    test('every contract code has its own dictionary text', () => {
        const codes = ['billing_not_launched', 'billing_unavailable', 'offer_outdated', 'offer_not_accepted', 'buyer_missing', 'downgrade_next_period',
            'payment_pending', 'invoice_not_open', 'too_many_reports', 'no_paid_period', 'payment_not_pending', 'payment_not_confirmed',
            'amount_mismatch', 'promo_invalid', 'promo_exhausted', 'not_found', 'conflict', 'forbidden', 'auth', 'network', 'rate_limit_exceeded',
            'plan_limit', 'plan_feature_required'];
        const texts = codes.map(code => msg(code));
        for (const text of texts) {
            expect(text).not.toBe(ru['billing.error.generic']);
            expect(text).not.toMatch(/^billing\./);
        }
        expect(new Set(texts).size).toBe(texts.length);
    });

    test('details.code distinguishes the two causes of billing_unavailable', () => {
        expect(msg('billing_unavailable', { code: 'BILLING_SELLER_MISSING' })).toBe(ru['billing.error.sellerMissing']);
        expect(msg('billing_unavailable', { code: 'BILLING_OFFER_MISSING' })).toBe(ru['billing.error.offerMissing']);
    });

    test('a validation answer names the localized field', () => {
        expect(msg('validation', { field: 'inn' }, 400)).toBe('Проверьте поле: ИНН');
        expect(msg('validation', { field: 'receipt' }, 400)).toBe(ru['billing.error.receiptInvalid']);
        expect(msg('validation', null, 400)).toBe(ru['billing.error.validation']);
    });

    test('a refund over the rest tells how much can be refunded', () => {
        expect(msg('refund_exceeds', { code: 'BILLING_REFUND_EXCEEDS', refundable_tyiyn: 49950 })).toContain('499.50');
    });

    test('an unknown code falls back to the generic text', () => {
        expect(msg('something_new')).toBe(ru['billing.error.generic']);
        expect(billingErrorMessage(null, t)).toBe(ru['billing.error.generic']);
    });

    test('field labels fall back to the raw name', () => {
        expect(billingFieldLabel('payer_inn', t)).toBe('ИНН плательщика');
        expect(billingFieldLabel('patch.price_month_som', t)).toBe('patch.price_month_som');
    });
});

describe('billingRequest', () => {
    afterEach(() => { (global as { fetch?: unknown }).fetch = undefined; });

    test('unwraps data of an ok answer', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { a: 1 } }) }) as unknown as typeof fetch;
        await expect(billingRequest('/x')).resolves.toEqual({ ok: true, data: { a: 1 } });
    });

    test('maps an error answer and a network failure', async () => {
        global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ ok: false, error: 'payment_pending' }) }) as unknown as typeof fetch;
        await expect(billingRequest('/x')).resolves.toMatchObject({ ok: false, status: 409, error: 'payment_pending' });
        global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
        await expect(billingRequest('/x')).resolves.toMatchObject({ ok: false, status: 0, error: 'network' });
    });
});
