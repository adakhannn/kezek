import { createTranslate } from '../../../i18n/translate';
import {
    financePeriodRange,
    parsePayoutAmount,
    parseStaffPayoutsReport,
    payoutFormError,
    payoutPayload,
    type PayoutForm,
} from '../../../screens/manage/finance/payoutsData';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000001' }));

const t = createTranslate('ru');
const form = (patch: Partial<PayoutForm> = {}): PayoutForm => ({
    kind: 'payout', amount: '1500', method: 'cash', reason: '', date: '2026-12-07', ...patch,
});

describe('payouts data', () => {
    test('the period range is the day, the whole month or the whole year (the website\'s financePeriodRange)', () => {
        expect(financePeriodRange('day', '2026-12-07')).toEqual({ dateFrom: '2026-12-07', dateTo: '2026-12-07' });
        expect(financePeriodRange('month', '2026-02-14')).toEqual({ dateFrom: '2026-02-01', dateTo: '2026-02-28' });
        expect(financePeriodRange('month', '2028-02-01')).toEqual({ dateFrom: '2028-02-01', dateTo: '2028-02-29' });
        expect(financePeriodRange('year', '2026-12-07')).toEqual({ dateFrom: '2026-01-01', dateTo: '2026-12-31' });
    });

    test('an answer without totals is an error, not zeros; amounts arrive as numbers', () => {
        expect(() => parseStaffPayoutsReport({ stats: {} })).toThrow();
        const report = parseStaffPayoutsReport({
            staffId: 's-1', dateFrom: '2026-12-01', dateTo: '2026-12-31',
            totals: { masterShare: '1000', tips: 200, accrued: 1200, paid: 500, toPay: 700, outstanding: 900, closedShifts: 2, openShifts: 1 },
            payouts: [{ id: 'p-1', kind: 'correction', amount: -100, method: 'transfer', reason: 'ошибка', paidAt: '2026-12-05T06:00:00Z', createdByName: 'Айгуль' }],
        });
        expect(report.totals).toMatchObject({ masterShare: 1000, outstanding: 900, openShifts: 1 });
        expect(report.payouts[0]).toMatchObject({ kind: 'correction', amount: -100, method: 'transfer', reason: 'ошибка' });
    });

    test('the amount: a comma or spaces are fine, at most two decimals, a minus only for a correction', () => {
        expect(parsePayoutAmount('1 500,5')).toBe(1500.5);
        expect(parsePayoutAmount('0.1')).toBe(0.1);
        expect(parsePayoutAmount('1.234')).toBeNaN();
        expect(parsePayoutAmount('abc')).toBeNaN();
        expect(payoutFormError(form(), t)).toBeNull();
        expect(payoutFormError(form({ amount: '0' }), t)).toBe(t('finance.payouts.amountInvalid'));
        expect(payoutFormError(form({ amount: '-100' }), t)).toBe(t('finance.payouts.amountInvalid'));
        expect(payoutFormError(form({ kind: 'correction', amount: '-100', reason: 'ош' }), t)).toBe(t('finance.payouts.reasonRequired'));
        expect(payoutFormError(form({ kind: 'correction', amount: '-100', reason: 'ошибка в смене' }), t)).toBeNull();
        expect(payoutFormError(form({ amount: '100000001' }), t)).toBe(t('finance.payouts.amountInvalid'));
    });

    test('today goes without paidAt (the server takes now); an earlier day is noon of that business day', () => {
        const now = new Date('2026-12-07T10:00:00Z');
        expect(payoutPayload(form({ reason: '  ' }), 'Asia/Bishkek', now)).toEqual({ kind: 'payout', amount: 1500, method: 'cash', reason: null });
        expect(payoutPayload(form({ date: '2026-12-05', reason: ' аванс ' }), 'Asia/Bishkek', now)).toEqual({
            kind: 'payout', amount: 1500, method: 'cash', reason: 'аванс', paidAt: '2026-12-05T06:00:00.000Z',
        });
    });
});
