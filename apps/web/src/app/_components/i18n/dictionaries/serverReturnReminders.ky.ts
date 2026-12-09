import type { serverReturnRemindersRu } from './serverReturnReminders.ru';

// Kyrgyz server messages of return reminders («Кайра келүү эскертмелери»); see serverReturnReminders.ru.ts.
export const serverReturnRemindersKy: Record<keyof typeof serverReturnRemindersRu, string> = {
    'server.returnReminders.unavailable': 'Кайра келүү эскертмелери азырынча жеткиликсиз.',
    'server.returnReminders.invalid': 'Сакталган жок: эскертүү жөндөөсүн текшериңиз.',
    'server.returnReminders.days': 'Мөөнөт 7ден 365 күнгө чейин.',
    'server.returnReminders.unauthorized': 'Жөндөөнү өзгөртүү үчүн аккаунтка кириңиз.',
    'server.returnReminders.serviceNotFound': 'Кызмат табылган жок.',
    'server.returnReminders.busy': 'Жөндөөлөр азыр жаңыртылып жатат. Бир нече секунддан кийин кайталаңыз.',
    'server.returnReminders.failed': 'Аракетти аткаруу мүмкүн болгон жок. Дагы бир жолу аракет кылыңыз.',
};
