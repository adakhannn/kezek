// Server messages of tariffs (FE-10, docs/billing/TARIFFS.md): each value is the exact Russian text a billing
// service returns in an API response, or a pattern of it with {placeholders}; ky and en translate it.
// Not part of the client bundle: only src/lib/serverMessages.ts and the billing services import it.
export const serverBillingRu = {
    // Limits (staff trigger, plan features)
    'server.billing.staffLimitStart': 'На тарифе «Старт» можно до {limit} активных мастеров. Перейдите на тариф «Студия» или отключите мастера.',
    'server.billing.staffLimitStudio': 'На тарифе «Студия» можно до {limit} активных мастеров. Перейдите на тариф «Команда» или отключите мастера.',
    'server.billing.staffLimitSalon': 'На тарифе «Команда» можно до {limit} активных мастеров. Перейдите на тариф «Сеть» или отключите мастера.',
    'server.billing.staffLimitOther': 'Достигнут лимит активных мастеров тарифа: {limit}. Смените тариф или отключите мастера.',
    'server.billing.featurePromotions': 'Создание акций доступно на тарифе «Студия» и выше.',
    'server.billing.featureVisitPackages': 'Пакеты визитов доступны на тарифе «Команда» и выше.',
    'server.billing.featureFinance': 'Изменение финансов и расчёт зарплаты доступны на тарифе «Студия» и выше.',

    // Owner and manager commands
    'server.billing.onlyOwner': 'Тарифом и оплатой управляет только владелец бизнеса.',
    'server.billing.noAccess': 'Нет доступа к тарифу этого бизнеса.',
    'server.billing.notLaunched': 'Тарифы ещё не запущены.',
    'server.billing.sellerMissing': 'Счета пока не выставляются: реквизиты Kelchi не заполнены.',
    'server.billing.offerMissing': 'Оферта для бизнесов ещё не опубликована.',
    'server.billing.offerOutdated': 'Оферта обновилась. Ознакомьтесь с новой версией и примите её.',
    'server.billing.offerNotAccepted': 'Примите оферту и правила тарифов, чтобы получить счёт.',
    'server.billing.buyerMissing': 'Укажите наименование, ИНН и адрес покупателя, чтобы получить счёт.',
    'server.billing.invalidField': 'Проверьте поле: {field}',
    'server.billing.planNotFound': 'Тариф не найден.',
    'server.billing.freePlan': 'Тариф «Старт» бесплатный: счёт не нужен.',
    'server.billing.downgradeNextPeriod': 'Переход на более дешёвый тариф действует со следующего периода.',
    'server.billing.notADowngrade': 'Выберите тариф дешевле текущего.',
    'server.billing.onlineStaffOverLimit': 'Онлайн-запись можно оставить не больше чем у стольких мастеров, сколько разрешает тариф.',
    'server.billing.paymentPending': 'Оплата по открытому счёту ещё проверяется.',
    'server.billing.invoiceNotFound': 'Счёт не найден.',
    'server.billing.invoiceNotOpen': 'Счёт уже оплачен или отменён.',
    'server.billing.tooManyReports': 'По этому счёту уже есть сообщения об оплате на проверке.',
    'server.billing.noPaidPeriod': 'Нет оплаченного периода.',
    'server.billing.receiptInvalid': 'Приложите чек в формате JPEG, PNG, WebP или PDF до 5 МБ.',
    'server.billing.receiptSaveFailed': 'Не удалось сохранить чек. Повторите попытку.',
    'server.billing.loadFailed': 'Не удалось загрузить данные тарифа.',
    'server.billing.saveFailed': 'Не удалось сохранить данные тарифа.',

    // Super admin commands
    'server.billing.paymentNotFound': 'Оплата не найдена.',
    'server.billing.paymentNotPending': 'Оплата уже рассмотрена.',
    'server.billing.paymentNotConfirmed': 'Возврат возможен только по подтверждённой оплате.',
    'server.billing.amountMismatch': 'Сумма оплаты не совпадает с суммой счёта.',
    'server.billing.reasonRequired': 'Укажите причину.',
    'server.billing.refundExceeds': 'Сумма возврата больше остатка оплаты.',
    'server.billing.promoInvalid': 'Промокод недействителен.',
    'server.billing.promoExhausted': 'Промокод больше нельзя использовать.',
    'server.billing.promoExists': 'Такой промокод уже есть.',
    'server.billing.offerVersionUsed': 'Эта версия оферты уже использовалась. Укажите новый номер версии.',
    'server.billing.businessNotFound': 'Бизнес не найден.',
    'server.billing.immutable': 'Документ нельзя изменить.',
    'server.billing.launchConfirmRequired': 'Подтвердите запуск тарифов.',
    'server.billing.exportRangeInvalid': 'Укажите период выгрузки не длиннее 366 дней.',
} as const;
