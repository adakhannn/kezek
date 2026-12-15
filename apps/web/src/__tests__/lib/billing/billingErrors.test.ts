import { billingFailure, staffLimitFailure } from '@/lib/billing/billingErrors';
import { translateServerMessage } from '@/lib/serverMessages';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

describe('staffLimitFailure', () => {
    test('maps the staff trigger error to 409 plan_limit with the plan to move to', () => {
        const failure = staffLimitFailure({ code: 'P0001', message: 'STAFF_LIMIT_REACHED:2:2:start' });
        expect(failure).toEqual({
            ok: false,
            status: 409,
            error: 'plan_limit',
            message: 'На тарифе «Старт» можно до 2 активных мастеров. Перейдите на тариф «Студия» или отключите мастера.',
            details: { code: 'STAFF_LIMIT_REACHED', active: 2, limit: 2, plan: 'start', upgrade_to: 'studio' },
        });
    });

    test.each([
        ['studio', 5, 'salon'],
        ['salon', 12, 'network'],
    ])('names the next plan after %s', (plan, limit, next) => {
        const failure = staffLimitFailure({ message: `STAFF_LIMIT_REACHED:${limit}:${limit}:${plan}` });
        expect(failure?.details.upgrade_to).toBe(next);
        expect(failure?.message).toContain(String(limit));
    });

    test('an unknown plan gets the generic text', () => {
        expect(staffLimitFailure('STAFF_LIMIT_REACHED:3:3:custom')?.message)
            .toBe('Достигнут лимит активных мастеров тарифа: 3. Смените тариф или отключите мастера.');
    });

    test('other errors are not a staff limit', () => {
        expect(staffLimitFailure({ message: 'duplicate key value' })).toBeNull();
        expect(staffLimitFailure(null)).toBeNull();
    });

    test('the message is translated for ky and en', () => {
        const failure = staffLimitFailure('STAFF_LIMIT_REACHED:5:5:studio');
        expect(translateServerMessage(failure!.message, 'en')).toBe('The Studio plan allows up to 5 active masters. Move to Team or deactivate a master.');
        expect(translateServerMessage(failure!.message, 'ky')).toContain('«Студия»');
    });
});

describe('billingFailure', () => {
    test.each([
        ['BILLING_NOT_LAUNCHED', 409, 'billing_not_launched'],
        ['BILLING_BUYER_MISSING', 409, 'buyer_missing'],
        ['BILLING_PAYMENT_PENDING', 409, 'payment_pending'],
        ['BILLING_INVOICE_NOT_FOUND', 404, 'not_found'],
        ['BILLING_DOWNGRADE_NEXT_PERIOD', 409, 'downgrade_next_period'],
        ['BILLING_PROMO_INVALID', 400, 'promo_invalid'],
        ['BILLING_IMMUTABLE:billing_invoices', 409, 'conflict'],
    ])('%s -> %i %s', (code, status, error) => {
        const failure = billingFailure('Test', { code: 'P0001', message: code });
        expect(failure).toMatchObject({ ok: false, status, error });
        expect(failure.details).toMatchObject({ code: code.split(':')[0] });
    });

    test('invalid input names the field', () => {
        expect(billingFailure('Test', { message: 'BILLING_INVALID_INPUT:inn' })).toMatchObject({
            status: 400, error: 'validation', message: 'Проверьте поле: inn', details: { field: 'inn' },
        });
    });

    test('offer errors carry the current version', () => {
        expect(billingFailure('Test', { message: 'BILLING_OFFER_NOT_ACCEPTED:v3' }).details).toMatchObject({ offer_version: 'v3' });
        expect(billingFailure('Test', { message: 'BILLING_OFFER_VERSION_MISMATCH:v3' })).toMatchObject({ error: 'offer_outdated' });
    });

    test('refund and amount details are numbers', () => {
        expect(billingFailure('Test', { message: 'BILLING_REFUND_EXCEEDS:12500' }).details).toMatchObject({ refundable_tyiyn: 12500 });
        expect(billingFailure('Test', { message: 'BILLING_AMOUNT_MISMATCH:1:99000' }).details).toMatchObject({ expected_tyiyn: 99000 });
    });

    test('a staff limit inside a billing command keeps its 409', () => {
        expect(billingFailure('Test', { message: 'STAFF_LIMIT_REACHED:2:2:start' })).toMatchObject({ status: 409, error: 'plan_limit' });
    });

    test('anything else is an internal error without the database text', () => {
        const failure = billingFailure('Test', { code: '42P01', message: 'relation "x" does not exist', details: 'x', hint: 'y' });
        expect(failure.status).toBe(500);
        expect(failure.error).toBe('internal');
        expect(failure.message).not.toContain('relation');
    });
});
