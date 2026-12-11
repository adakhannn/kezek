// Server messages of the client card («Клиенты», client card step 1; FE-10): each value is the exact Russian text the
// client card routes return; ky and en translate it. Not part of the client bundle: only src/lib/serverMessages.ts
// and src/lib/clientCard/* import these.
export const serverClientsRu = {
    'server.clients.invalid': 'Проверьте поиск или выбранного клиента.',
    'server.clients.unauthorized': 'Войдите, чтобы открыть клиентов.',
    'server.clients.forbidden': 'Нет доступа к этому клиенту.',
    'server.clients.notFound': 'Клиент не найден.',
    'server.clients.failed': 'Не удалось загрузить клиентов. Попробуйте ещё раз.',
} as const;
