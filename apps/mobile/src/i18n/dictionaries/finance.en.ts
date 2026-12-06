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
};
