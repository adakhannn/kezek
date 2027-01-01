// Server messages of «Настройки → Разделы» (docs/BUSINESS_SECTIONS.md, FE-10): each value is the exact Russian text a
// service returns in an API response; ky and en translate it. Not part of the client bundle: only
// src/lib/serverMessages.ts and src/lib/sections/* import these.
export const serverSectionsRu = {
    'server.sections.offSupplies': 'Раздел «Закупки» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offVisitPackages': 'Раздел «Пакеты визитов» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offGiftCertificates': 'Раздел «Подарочные сертификаты» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offPromotions': 'Раздел «Акции» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offAssistant': 'Раздел «Помощник» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offReports': 'Раздел «Отчёты» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offFinance': 'Раздел «Финансы» выключен: смены, выплаты и суммы сейчас не записываются. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offFinancePackage': 'Раздел «Финансы» выключен, поэтому пакет с предоплатой продать нельзя. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offFinanceCertificate': 'Раздел «Финансы» выключен, поэтому сертификат продать нельзя. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.financeOpen': 'Раздел «Финансы» пока нельзя выключить: есть открытая смена, невыплаченные мастеру деньги, предоплаченный пакет с неиспользованными визитами или подарочный сертификат с остатком.',
    'server.sections.attendanceNeedsShift': 'Раздел «Финансы» снова включён. Завершите визит в смене.',
    'server.sections.attendanceBeforeFinanceOff': 'Этот визит был до выключения раздела «Финансы». Его отметит владелец.',
    'server.sections.ownerOnly': 'Включать и выключать разделы может только владелец бизнеса.',
    'server.sections.forbidden': 'Вы не работаете в этом бизнесе.',
    'server.sections.invalid': 'Такого раздела нет. Обновите страницу.',
    'server.sections.unavailable': 'Не удалось загрузить или сохранить разделы. Попробуйте ещё раз.',
} as const;
