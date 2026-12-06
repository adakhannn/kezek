/**
 * Shift money words shared by the master and the owner screens (docs/FINANCE_RULES.md): payment
 * methods, tips, the promotion discount, the top-up to the hourly minimum, open shifts and the
 * daily cash. The same texts as the website (finance.*).
 */
export const financeRu = {
    'finance.payment.method': 'Способ оплаты',
    'finance.payment.cash': 'Наличные',
    'finance.payment.card': 'Карта',
    'finance.payment.transfer': 'Перевод',
    'finance.payment.package': 'Пакет',
    'finance.payment.transferHint': 'Перевод — Mbank, O!Dengi, QR.',
    'finance.payment.packageHint': 'Оплачено пакетом визитов — способ ставит система.',
    'finance.tips': 'Чаевые',
    'finance.tipHint': '100% мастеру, не входит в оборот',
    'finance.tipLine': 'Чаевые: {amount}',
    'finance.discountLine': 'Скидка по акции: {amount} — оплачивает салон',
    'finance.bookingLocked': 'Запись уже сохранена в смене — её нельзя заменить',
    'finance.bookingRowLocked': 'Строку с записью клиента нельзя удалить или привязать к другой записи после сохранения.',
} as const;
