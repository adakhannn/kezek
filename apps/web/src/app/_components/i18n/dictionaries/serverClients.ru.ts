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
} as const;
