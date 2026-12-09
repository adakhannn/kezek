// Server messages of the staff day-off picks (day-off CONTRACT §4, §7.1; FE-10): each value is the exact Russian text a
// service returns in an API response, or a pattern of it with {placeholders}; ky and en translate it. Not part of the
// client bundle: only src/lib/serverMessages.ts and src/lib/dayOff/* import these.
export const serverDayOffRu = {
    'server.dayOff.unavailable': 'Выбор выходных пока недоступен.',
    'server.dayOff.disabled': 'Выбор выходных в этом бизнесе выключен.',
    'server.dayOff.forbidden': 'Нет доступа к выходным этого сотрудника.',
    'server.dayOff.notFound': 'Выходной не найден. Обновите страницу.',
    'server.dayOff.invalid': 'Проверьте дату выходного.',
    'server.dayOff.modeFixed': 'Ваши выходные задаёт руководитель.',
    'server.dayOff.past': 'Этот день уже прошёл.',
    'server.dayOff.frozen': 'Эта неделя уже закрыта. Изменить выходной может только руководитель.',
    'server.dayOff.notOpen': 'Выбор на эту неделю откроется {date} в {time}.',
    'server.dayOff.notWorkingDay': 'В этот день вы не работаете по графику.',
    'server.dayOff.quota.one': 'На этой неделе вы уже выбрали {quota} выходной день — больше нельзя.',
    'server.dayOff.quota.few': 'На этой неделе вы уже выбрали {quota} выходных дня — больше нельзя.',
    'server.dayOff.quota.many': 'На этой неделе вы уже выбрали {quota} выходных дней — больше нельзя.',
    'server.dayOff.taken': 'Этот день уже занят: {name}.',
    'server.dayOff.hasBookings': 'На этот день уже есть запись. Попросите руководителя перенести её.',
    'server.dayOff.stale': 'График только что изменился. Обновите экран и попробуйте снова.',
    'server.dayOff.overlap': 'У мастера выбранный выходной {dates}. Сначала снимите его.',
    'server.dayOff.occupied': 'В эти дни в группе филиалов уже кто-то отдыхает. Подтвердите, чтобы назначить сверх правила.',
    'server.dayOff.busy': 'Сейчас много запросов. Повторите через несколько секунд.',
    'server.dayOff.failed': 'Не удалось сохранить выходной. Изменения не применены.',
    'server.dayOff.invalidWeekStart': 'Неделя должна начинаться с понедельника.',
    'server.dayOff.invalidProfile': 'Укажите режим «Постоянные» или «Выбирает сам» и лимит от 0 до 7.',
} as const;
