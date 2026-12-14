// Server messages of the AI business assistant «Помощник» (docs/assistant/ASSISTANT.md; FE-10): each value is the exact
// Russian text the assistant API returns, ky and en translate it. The texts the chat stream itself writes (stream.*) are
// picked by the request locale in src/lib/assistant/assistantMessages.ts. Not part of the client bundle.
export const serverAssistantRu = {
    'server.assistant.unavailable': 'Помощник пока недоступен.',
    'server.assistant.forbidden': 'Помощник доступен владельцу, администратору и менеджеру бизнеса.',
    'server.assistant.invalidRequest': 'Не удалось прочитать вопрос. Обновите страницу и спросите ещё раз.',
    'server.assistant.questionTooLong': 'Вопрос слишком длинный: не больше 1000 символов.',
    'server.assistant.rateLimited': 'Слишком много вопросов подряд. Подождите минуту.',
    'server.assistant.quotaExhausted': 'Вопросы к помощнику на этот месяц закончились.',
    'server.assistant.quotaUnavailable': 'Не удалось проверить лимит вопросов. Попробуйте позже.',
    'server.assistant.stream.failed': 'Помощник не смог ответить. Попробуйте ещё раз — вопрос не засчитан.',
    'server.assistant.stream.interrupted': 'Ответ прервался. Попробуйте спросить ещё раз.',
    'server.assistant.stream.tooBroad': 'Вопрос получился слишком широким: я ответил по тому, что успел посмотреть. Уточните период, филиал или мастера.',
    'server.assistant.stream.providerUnavailable': 'Помощник временно недоступен, попробуйте позже.',
    'server.assistant.stream.refused': 'На этот вопрос я ответить не могу. Спросите о записях, деньгах, клиентах или загрузке вашего бизнеса.',
    'server.assistant.draft.notFound': 'Черновик записи не найден.',
    'server.assistant.draft.expired': 'Черновик устарел: прошло больше 30 минут. Попросите помощника подготовить запись заново.',
    'server.assistant.draft.cancelled': 'Этот черновик уже отменён.',
    'server.assistant.draft.alreadyConfirmed': 'По этому черновику запись уже создана.',
    'server.assistant.draft.busy': 'Запись по этому черновику уже создаётся. Подождите немного.',
    'server.assistant.draft.phoneRequired': 'Введите телефон нового клиента.',
    'server.assistant.draft.phoneInvalid': 'Неверный номер телефона. Пример: +996555123456.',
    'server.assistant.draft.nameInvalid': 'Введите имя и фамилию клиента: буквы, пробел, дефис или апостроф, до 60 символов.',
    'server.assistant.draft.slotTaken': 'Это время уже занято. Попросите помощника подобрать другое время.',
    'server.assistant.draft.invalidRequest': 'Не удалось прочитать запрос. Обновите страницу и попробуйте ещё раз.',
    'server.assistant.draft.rateLimited': 'Слишком много действий подряд. Подождите минуту.',
    'server.assistant.draft.unavailable': 'Не удалось создать запись. Попробуйте ещё раз через минуту.',
} as const;
