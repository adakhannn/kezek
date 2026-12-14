// Server messages of the owner reports («Отчёты», docs/analytics/REPORTS.md; FE-10): each value is the exact Russian text
// the reports service returns, ky and en translate it. Not part of the client bundle: only src/lib/serverMessages.ts and
// src/lib/reports/* import these.
export const serverReportsRu = {
    'server.reports.rangeInvalid': 'Выберите период не длиннее 366 дней, начало не позже окончания.',
    'server.reports.scopeInvalid': 'Филиал или мастер не найден в вашем бизнесе.',
    'server.reports.forbidden': 'Отчёты доступны владельцу, администратору и менеджеру бизнеса.',
    'server.reports.failed': 'Не удалось построить отчёт. Попробуйте ещё раз.',
    'server.reports.untitledService': 'Без названия',
    'server.reports.weeklyDigest.unavailable': 'Итоги недели сейчас недоступны. Попробуйте позже.',
    'server.reports.weeklyDigest.forbidden': 'Итоги недели доступны владельцу, администратору и менеджеру бизнеса.',
    'server.reports.weeklyDigest.ownerOnly': 'Письмо с итогами недели включает и выключает владелец бизнеса.',
    'server.reports.weeklyDigest.invalid': 'Передайте email_enabled: true или false.',
    'server.reports.weeklyDigest.linkInvalid': 'Ссылка устарела или неверна. Выключить письмо можно в настройках бизнеса.',
} as const;
