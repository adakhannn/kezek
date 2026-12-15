// Server messages of favorites («Избранное», favorites CONTRACT §3A; FE-10): each value is the exact Russian text a
// service returns in an API response, or a pattern of it with {placeholders}; ky and en translate it. Not part of the
// client bundle: only src/lib/serverMessages.ts and src/lib/favorites/* import these.
export const serverFavoritesRu = {
    'server.favorites.unavailable': 'Избранное пока недоступно.',
    'server.favorites.invalid': 'Проверьте данные запроса.',
    'server.favorites.unauthorized': 'Войдите, чтобы сохранять в избранное.',
    'server.favorites.notFound': 'Филиал не найден или больше не принимает записи.',
    'server.favorites.limit': 'В избранном уже {limit} заведений — уберите одно, чтобы добавить новое.',
    'server.favorites.busy': 'Избранное сейчас обновляется. Повторите через несколько секунд.',
    'server.favorites.failed': 'Не удалось обновить избранное. Попробуйте ещё раз.',
} as const;
