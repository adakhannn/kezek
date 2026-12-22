// Server messages of the client card («Клиенты», client card step 1; FE-10): each value is the exact Russian text the
// client card routes return; ky and en translate it. Not part of the client bundle: only src/lib/serverMessages.ts
// and src/lib/clientCard/* import these.
export const serverClientsRu = {
    'server.clients.invalid': 'Проверьте поиск или выбранного клиента.',
    'server.clients.unauthorized': 'Войдите, чтобы открыть клиентов.',
    'server.clients.forbidden': 'Нет доступа к этому клиенту.',
    'server.clients.notFound': 'Клиент не найден.',
    'server.clients.failed': 'Не удалось загрузить клиентов. Попробуйте ещё раз.',
    'server.clients.noteInvalid': 'Заметка должна быть от 1 до 1000 символов.',
    'server.clients.noteBadBooking': 'Эта запись не относится к этому клиенту.',
    'server.clients.noteNotFound': 'Заметка не найдена — возможно, её уже удалили.',
    'server.clients.noteForbidden': 'Изменять и удалять можно только свои заметки.',
    'server.clients.noteConflict': 'Заметка изменилась, обновите.',
    'server.clients.noteFailed': 'Не удалось сохранить заметку. Попробуйте ещё раз.',
    'server.clients.pinnedInvalid': 'Передайте от 1 до 200 записей.',
    'server.clients.mergeForbidden': 'Склеивать карточки может только владелец.',
    'server.clients.mergeInvalid': 'Эти карточки нельзя склеить.',
    'server.clients.mergeFailed': 'Не удалось склеить карточки. Попробуйте ещё раз.',
    'server.clients.unmergeFailed': 'Не удалось разъединить карточки. Попробуйте ещё раз.',
    'server.clients.deleteNotGuest': 'Данные клиента с аккаунтом удаляются вместе с аккаунтом.',
    'server.clients.deleteHasUpcoming': 'У клиента есть предстоящие записи. Сначала отмените их, потом удалите данные.',
    'server.clients.deleteConfirmMismatch': 'Последние 4 цифры номера не совпадают.',
    'server.clients.deleteFailed': 'Не удалось удалить данные клиента. Попробуйте ещё раз.',
    'server.clients.lookupFailed': 'Поиск не удался. Попробуйте ещё раз.',
    'server.clients.importInvalid': 'Проверьте файл: нужно от 1 до 3000 строк с телефонами.',
    'server.clients.importLimit': 'Из файлов уже загружено 20 000 клиентов — больше добавить нельзя.',
    'server.clients.importFailed': 'Не удалось загрузить клиентов из файла. Попробуйте ещё раз.',
} as const;
