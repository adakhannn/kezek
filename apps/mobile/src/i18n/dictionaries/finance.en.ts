import type { financeRu } from './finance.ru';

export const financeEn: Record<keyof typeof financeRu, string> = {
    'finance.payment.method': 'Payment method',
    'finance.payment.cash': 'Cash',
    'finance.payment.card': 'Card',
    'finance.payment.transfer': 'Transfer',
    'finance.payment.package': 'Package',
    'finance.payment.transferHint': 'Transfer: Mbank, O!Dengi, QR.',
    'finance.payment.packageHint': 'Paid with a visit package; the system sets the method.',
    'finance.tips': 'Tips',
    'finance.tipHint': '100% to the master, not part of the turnover',
    'finance.tipLine': 'Tips: {amount}',
    'finance.discountLine': 'Promotion discount: {amount}, paid by the salon',
    'finance.bookingLocked': 'This booking is saved in the shift and cannot be replaced',
    'finance.bookingRowLocked': 'A row linked to a client booking cannot be removed or linked to another booking once saved.',
    'finance.topup.master': 'Top-up to the minimum',
    'finance.topup.owner': 'Top-up to the minimum (from the salon cash)',
    'finance.discount': 'Promotion discounts (paid by the salon)',
    'finance.autoClosed': 'Closed automatically — check the hours',
    'finance.autoClosedHint': 'The master did not close the shift; the system closed it by the schedule.',
    'finance.salonNegativeHint': 'Negative: the salon paid the top-up to the minimum or a promotion discount from its cash.',
};
