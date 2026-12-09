// Server messages of return reminders («Напоминания о повторном визите», return reminders CONTRACT §3B; FE-10): each
// value is the exact Russian text a service returns in an API response, or a pattern of it with {placeholders}; ky and
// en translate it. Not part of the client bundle: only src/lib/serverMessages.ts and src/lib/returnReminders/* import
// these.
export const serverReturnRemindersRu = {
    'server.returnReminders.unavailable': 'Напоминания о повторном визите пока недоступны.',
    'server.returnReminders.invalid': 'Не удалось сохранить: проверьте настройку напоминания.',
    'server.returnReminders.days': 'Срок — от 7 до 365 дней.',
    'server.returnReminders.unauthorized': 'Войдите, чтобы изменить настройку.',
    'server.returnReminders.serviceNotFound': 'Услуга не найдена.',
    'server.returnReminders.busy': 'Настройки сейчас обновляются. Повторите через несколько секунд.',
    'server.returnReminders.failed': 'Не удалось выполнить действие. Попробуйте ещё раз.',
} as const;
