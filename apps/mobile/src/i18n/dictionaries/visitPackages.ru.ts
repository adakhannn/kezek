/**
 * Visit packages fix pack (2026-12-11, FIX_SPEC items 21–26): strict plan form, sold list with status and
 * cancel/refund (D2), the sale's branch and price check, the client's «Мои пакеты», the prepaid booking
 * wording and the shift line labels. The website shows the same texts.
 */
export const visitPackagesRu = {
    // Plan form
    'ops.packages.form.discountPercentValue': 'Скидка, %',
    'ops.packages.form.visitPrice': 'Цена за визит',
    'ops.packages.form.error.percentRange': 'Скидка в процентах: от 1 до 100',
    'ops.packages.form.error.visitPrice': 'Цена за визит: больше 0 и не больше 100 000 сом',
    'ops.packages.form.prepaidNoDiscount': 'Пакет с ценой — предоплата: скидки нет, визит стоит цена / число визитов.',
    'ops.packages.form.futureSalesOnly': 'Изменения действуют только для новых продаж. Уже проданные пакеты сохраняют свои условия.',
    // Plan list and kinds
    'ops.packages.benefitPrepaid': 'Предоплата · {price}',
    'ops.packages.benefitPercent': 'Клубная карта · {value}%',
    'ops.packages.benefitVisitPrice': 'Клубная карта · цена за визит {price}',
    'ops.packages.kindPrepaid': 'Предоплата',
    'ops.packages.kindCard': 'Клубная карта',
    // Sale
    'ops.packages.sell.branch': 'Филиал продажи',
    'ops.packages.sell.selectBranch': 'Выберите филиал продажи',
    'ops.packages.sell.confirmPrice': 'Продать за {price}',
    'ops.packages.sell.failed': 'Не удалось продать пакет',
    // Sold list
    'ops.packages.sold.clientDeleted': 'Клиент удалён',
    'ops.packages.sold.clientNoName': 'Клиент без имени',
    'ops.packages.sold.state.active': 'Активен',
    'ops.packages.sold.state.expired': 'Истёк',
    'ops.packages.sold.state.usedUp': 'Использован',
    'ops.packages.sold.state.cancelled': 'Отменён',
    'ops.packages.sold.branch': 'Филиал',
    'ops.packages.sold.seller': 'Продал',
    'ops.packages.sold.free': 'бесплатно',
    'ops.packages.sold.cancelledLine': 'Отменён: {reason}, возврат {amount}',
    // Cancel / refund (D2)
    'ops.packages.cancel.button': 'Отменить пакет',
    'ops.packages.cancel.title': 'Отменить проданный пакет?',
    'ops.packages.cancel.refund': 'Вернуть клиенту: {amount}, {method}',
    'ops.packages.cancel.noRefund': 'Возврата нет: пакет продан без оплаты или уже использован',
    'ops.packages.cancel.hint': 'Сумму считает система. Пакет перестанет действовать, списанные визиты останутся как есть.',
    'ops.packages.cancel.reason': 'Причина отмены',
    'ops.packages.cancel.reasonPrompt': 'Укажите причину отмены — не короче 3 символов.',
    'ops.packages.cancel.keep': 'Не отменять',
    'ops.packages.cancel.confirm': 'Отменить пакет',
    'ops.packages.cancel.done': 'Пакет отменён',
    'ops.packages.cancel.doneRefund': 'Пакет отменён, вернуть клиенту {amount}',
    'ops.packages.cancel.refundChanged': 'Сумма возврата изменилась: {amount}. Проверьте и подтвердите ещё раз.',
    'ops.packages.cancel.failed': 'Не удалось отменить продажу пакета',
    // Client cabinet
    'cabinet.packages.kindPrepaid': 'Оплачен заранее',
    'cabinet.packages.cardPercent': 'Скидка {value}% на каждый визит',
    'cabinet.packages.cardVisitPrice': 'Визит по цене {price}',
    'cabinet.packages.anyService': 'любая услуга',
    'cabinet.packages.allBranches': 'все филиалы',
    'cabinet.packages.status.expired': 'Истёк',
    'cabinet.packages.status.usedUp': 'Использован',
    'cabinet.packages.status.cancelled': 'Отменён',
    // Booking details: a prepaid visit owes nothing for the covered service
    'cabinet.details.paidByPackage': 'Оплачено пакетом «{name}»',
    'cabinet.details.paidByPackageRemaining': 'Оплачено пакетом «{name}», осталось визитов: {remaining}',
    'cabinet.details.payableOtherServices': 'К оплате за другие услуги: {amount}',
    // Shift line labels
    'finance.discountLineClubCard': 'Скидка по клубной карте «{plan}»: {amount} — оплачивает бизнес',
    'finance.packageVisitLine': 'Визит по пакету «{plan}»',
    'finance.packageVisitLineAmount': 'Визит по пакету «{plan}»: {amount}',
    'ops.packages.sold.statusUsedUp': 'Использованные',
    'ops.packages.sold.statusCancelled': 'Отменённые',
    'ops.packages.cancel.expiredRefund': 'Возврат: {amount} — срок пакета истёк, неиспользованные визиты не возвращаются',
    'ops.packages.error.packageCancelled': 'Пакет уже отменён. Обновите список.',
    'ops.packages.error.visitPending': 'Сначала закройте смену с визитом по этому пакету',
} as const;
