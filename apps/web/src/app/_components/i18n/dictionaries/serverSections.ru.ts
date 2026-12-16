// Server messages of «Настройки → Разделы» (docs/BUSINESS_SECTIONS.md, FE-10): each value is the exact Russian text a
// service returns in an API response; ky and en translate it. Not part of the client bundle: only
// src/lib/serverMessages.ts and src/lib/sections/* import these.
export const serverSectionsRu = {
    'server.sections.offSupplies': 'Раздел «Закупки» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offVisitPackages': 'Раздел «Пакеты визитов» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offPromotions': 'Раздел «Акции» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offAssistant': 'Раздел «Помощник» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.offReports': 'Раздел «Отчёты» выключен. Владелец может включить его в «Настройки → Разделы».',
    'server.sections.ownerOnly': 'Включать и выключать разделы может только владелец бизнеса.',
    'server.sections.forbidden': 'Вы не работаете в этом бизнесе.',
    'server.sections.invalid': 'Такого раздела нет. Обновите страницу.',
    'server.sections.unavailable': 'Не удалось загрузить или сохранить разделы. Попробуйте ещё раз.',
} as const;
