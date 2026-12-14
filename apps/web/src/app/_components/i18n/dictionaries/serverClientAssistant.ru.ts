// Server messages of the client booking chat «Записаться в чате» (docs/assistant/ASSISTANT.md §v3; FE-10): each value is
// the exact Russian text the API returns, ky and en translate it. The texts the chat stream itself writes (stream.*) are
// picked by the request locale in src/lib/assistant/clientAssistantMessages.ts. Not part of the client bundle.
export const serverClientAssistantRu = {
    'server.clientAssistant.unavailable': 'Чат временно недоступен, запишитесь обычным способом.',
    'server.clientAssistant.authRequired': 'Войдите, чтобы записаться в чате.',
    'server.clientAssistant.salonNotFound': 'Салон не найден.',
    'server.clientAssistant.invalidRequest': 'Не удалось прочитать сообщение. Обновите страницу и напишите ещё раз.',
    'server.clientAssistant.messageTooLong': 'Сообщение слишком длинное: не больше 500 символов.',
    'server.clientAssistant.rateLimited': 'Слишком много сообщений в чат. Попробуйте позже или запишитесь обычным способом.',
    'server.clientAssistant.limiterUnavailable': 'Не удалось проверить лимит сообщений в чате. Попробуйте позже.',
    'server.clientAssistant.stream.failed': 'Не получилось ответить. Попробуйте написать ещё раз.',
    'server.clientAssistant.stream.interrupted': 'Ответ прервался. Напишите ещё раз.',
    'server.clientAssistant.stream.tooBroad': 'Я не успел всё проверить. Уточните, пожалуйста, услугу, день или мастера.',
    'server.clientAssistant.stream.refused': 'На это я ответить не могу. Спросите об услугах, ценах или свободном времени салона.',
    'server.clientAssistant.draft.notFound': 'Эта запись из чата не найдена.',
    'server.clientAssistant.draft.expired': 'Время на подтверждение истекло. Попросите чат подобрать время заново.',
    'server.clientAssistant.draft.cancelled': 'Эта запись из чата уже отменена.',
    'server.clientAssistant.draft.alreadyConfirmed': 'Вы уже записаны по этой карточке.',
    'server.clientAssistant.draft.busy': 'Запись уже создаётся. Подождите немного.',
    'server.clientAssistant.draft.slotTaken': 'Это время уже заняли. Попросите чат подобрать другое.',
    'server.clientAssistant.draft.rateLimited': 'Слишком много нажатий подряд. Подождите минуту.',
    'server.clientAssistant.draft.unavailable': 'Не удалось записаться. Попробуйте ещё раз через минуту.',
    'server.clientAssistant.settings.forbidden': 'Включать чат-запись может только владелец бизнеса.',
    'server.clientAssistant.settings.unavailable': 'Не удалось загрузить настройки чат-записи. Попробуйте позже.',
    'server.clientAssistant.settings.invalid': 'Не удалось сохранить настройку чат-записи. Обновите страницу.',
} as const;
