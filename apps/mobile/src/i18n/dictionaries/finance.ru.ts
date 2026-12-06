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
    'finance.topup.master': 'Доплата до минимума',
    'finance.topup.owner': 'Доплата до минимума (из кассы салона)',
    'finance.discount': 'Скидки по акциям (оплачивает салон)',
    'finance.autoClosed': 'Закрыта автоматически — проверьте часы',
    'finance.autoClosedHint': 'Мастер не закрыл смену, система закрыла её сама по расписанию.',
    'finance.salonNegativeHint': 'Минус: доплату до минимума или скидку по акции салон оплатил из своей кассы.',
    'finance.preliminary': 'предварительно',
    'finance.preliminaryTitle': 'Открытые смены (предварительно)',
    'finance.preliminaryHint': 'Смены ещё не закрыты: суммы могут измениться. В итоги выше они не входят.',
    'finance.preliminaryShifts': 'Открытых смен: {count}',
    'finance.preliminaryAmount': 'Предварительно: {amount}',
    'finance.closedOnly': 'Только закрытые смены',
} as const;
