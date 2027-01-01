// Server messages of the gift certificates (docs/GIFT_CERTIFICATES.md, FE-10): each value is the exact Russian text a service
// returns in an API response; ky and en translate it. Not part of the client bundle.
export const serverCertificatesRu = {
    'server.certificates.forbidden': 'Сертификаты продаёт и меняет только владелец бизнеса.',
    'server.certificates.notFound': 'Сертификат с таким кодом не найден. Проверьте код: в нём 12 букв и цифр.',
    'server.certificates.saleInvalid': 'Проверьте сертификат: сумма от 1 до 1 000 000 сом без тыйынов, имена до 80 знаков.',
    'server.certificates.branchRequired': 'Выберите филиал, который принял деньги.',
    'server.certificates.branchInvalid': 'Этот филиал закрыт или недоступен. Обновите страницу.',
    'server.certificates.keyRequired': 'Не удалось продать сертификат. Обновите страницу и попробуйте снова.',
    'server.certificates.requestReused': 'Этот сертификат уже продан с другими данными. Обновите страницу.',
    'server.certificates.dateInvalid': 'Срок можно только продлить: выберите дату позже нынешней, не дальше пяти лет.',
    'server.certificates.reasonRequired': 'Укажите причину возврата, от 3 до 500 знаков.',
    'server.certificates.inOpenShift': 'Сертификатом платят в смене, которая ещё открыта. Закройте её или снимите сертификат, потом верните деньги.',
    'server.certificates.stale': 'Сертификат за это время изменился. Обновите страницу.',
    'server.certificates.cancelled': 'Деньги по этому сертификату возвращены, он больше не действует.',
    'server.certificates.expired': 'Срок сертификата закончился. Владелец может его продлить.',
    'server.certificates.soldLater': 'Сертификат продан позже дня этой смены.',
    'server.certificates.empty': 'На сертификате ничего не осталось.',
    'server.certificates.shiftChanged': 'Смена изменилась. Обновите её и попробуйте снова.',
    'server.certificates.shiftClosed': 'Смена уже закрыта.',
    'server.certificates.busy': 'С сертификатом или сменой сейчас работает кто-то ещё. Попробуйте снова через несколько секунд.',
    'server.certificates.noShiftAccess': 'Нет доступа к этой смене.',
    'server.certificates.failed': 'Не удалось выполнить действие с сертификатом. Попробуйте ещё раз.',
} as const;
