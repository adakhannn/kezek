/**
 * The window that sells a visit package. It opens in the cabinet and from the client card on the page of a booking, which is outside
 * the work cabinets, so its texts travel with every page (scripts/check-i18n-client.mjs).
 */
export const packageSaleRu = {
    'dashboard.visitPackages.loadError': 'Не удалось загрузить список пакетов',
    'dashboard.visitPackages.sell.title': 'Продать пакет визитов',
    'dashboard.visitPackages.sell.clientLabel': 'Клиент',
    'dashboard.visitPackages.sell.choosePlan': 'Выберите тип пакета',
    'dashboard.visitPackages.sell.visitsLabel': 'Визиты',
    'dashboard.visitPackages.sell.validityDaysLabel': 'Срок (дней)',
    'dashboard.visitPackages.sell.discountLabel': 'Скидка',
    'dashboard.visitPackages.sell.pricePerVisitLabel': 'Цена за визит',
    'dashboard.visitPackages.sell.priceLabel': 'Цена',
    'dashboard.visitPackages.sell.paymentMethod': 'Как оплатили',
    'dashboard.visitPackages.sell.cancel': 'Отмена',
    'dashboard.visitPackages.sell.confirm': 'Продать пакет',
    'dashboard.visitPackages.sell.selling': 'Оформление...',
    'dashboard.visitPackages.sell.success': 'Пакет успешно продан',
    'dashboard.visitPackages.sell.noPlansTitle': 'Нет активных пакетов',
    'dashboard.visitPackages.sell.noPlans': 'Нет активных типов пакетов. Создайте пакет в разделе «Пакеты визитов».',
    'dashboard.visitPackages.sell.selectPlan': 'Выберите пакет',
    'dashboard.visitPackages.sell.button': 'Продать пакет',
    'finance.payment.cash': 'Наличные',
    'finance.payment.card': 'Карта',
    'finance.payment.transfer': 'Перевод (Mbank, O!Dengi, QR)',
    'sections.financeSale': 'Раздел «Финансы» выключен, поэтому пакеты с предоплатой сейчас не продаются.',
} as const;
