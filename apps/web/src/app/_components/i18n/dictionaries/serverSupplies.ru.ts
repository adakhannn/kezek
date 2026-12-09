// Server messages of supplies («Закупки», supplies CONTRACT §3, §6; FE-10): each value is the exact Russian text a
// service returns in an API response, or a pattern of it with {placeholders}; ky and en translate it. Not part of the
// client bundle: only src/lib/serverMessages.ts and src/lib/supplies/* import these.
export const serverSuppliesRu = {
    'server.supplies.unavailable': 'Закупки пока недоступны.',
    'server.supplies.invalid': 'Проверьте данные закупки.',
    'server.supplies.forbidden': 'Нет доступа к закупкам этого филиала.',
    'server.supplies.notFound': 'Пункт или закупка не найдены. Обновите страницу.',
    'server.supplies.duplicate': 'Такой пункт уже есть в списке. Отметьте «Тоже нужно».',
    'server.supplies.limit': 'В списке слишком много пунктов: не больше {limit}.',
    'server.supplies.addDisabled': 'Руководитель выключил добавление пунктов мастерами.',
    'server.supplies.roundDone': 'Эта закупка уже завершена. Обновите страницу.',
    'server.supplies.branchInactive': 'Филиал неактивен: список закупок доступен только для просмотра.',
    'server.supplies.notPending': 'Этот пункт уже отмечен. Обновите страницу.',
    'server.supplies.datePast': 'Эта дата уже прошла. Выберите сегодняшний или будущий день.',
    'server.supplies.empty': 'В списке нет пунктов для покупки.',
    'server.supplies.notShopping': 'Закупка ещё не начата.',
    'server.supplies.busy': 'Список закупок сейчас обновляют. Повторите через несколько секунд.',
    'server.supplies.failed': 'Не удалось сохранить изменения в закупках. Попробуйте ещё раз.',
} as const;
