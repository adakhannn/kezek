export const schedulingRu = {
    'scheduling.transferHint': 'Изменится основной филиал. Обычный график переедет в новый филиал с сегодняшнего дня, по его часам работы. Записи клиентов останутся в старом филиале: после перевода покажем те, что выпали из графика.',
    'scheduling.start': 'Начало', 'scheduling.end': 'Окончание',
    'scheduling.add': 'Добавить интервал', 'scheduling.remove': 'Удалить',
    'scheduling.work': 'Рабочее время', 'scheduling.breaks': 'Перерывы',
    'scheduling.off': 'Выходной', 'scheduling.closed': 'Закрыто',
    'scheduling.invalid': 'Проверьте интервалы: начало раньше окончания, без пересечений, перерывы внутри рабочего времени.',
    'scheduling.branchHint': 'Задайте часы отдельно для каждого дня. Сохранение не назначает сотрудникам новый график.',
    'scheduling.previous': 'Предыдущие 14 дней', 'scheduling.next': 'Следующие 14 дней',
    'scheduling.today': 'Сегодня',
} as const;
export const schedulingKy: Record<keyof typeof schedulingRu, string> = {
    'scheduling.transferHint': 'Негизги филиал өзгөрөт. Кадимки график бүгүндөн тартып жаңы филиалга анын иш убактысы боюнча өтөт. Кардарлардын жазылуулары эски филиалда калат: которгондон кийин графиктен чыгып калгандарын көрсөтөбүз.',
    'scheduling.start': 'Башталышы', 'scheduling.end': 'Аякташы',
    'scheduling.add': 'Убакыт аралыгын кошуу', 'scheduling.remove': 'Өчүрүү',
    'scheduling.work': 'Жумуш убактысы', 'scheduling.breaks': 'Тыныгуулар',
    'scheduling.off': 'Дем алыш', 'scheduling.closed': 'Жабык',
    'scheduling.invalid': 'Убакыт аралыктарын текшериңиз: башталышы аякташынан эрте, аралыктар кесилишпейт, тыныгуулар жумуш убактысынын ичинде болушу керек.',
    'scheduling.branchHint': 'Ар бир күндүн иш убактысын өзүнчө белгилеңиз. Сактоо кызматкерлерге жаңы график дайындабайт.',
    'scheduling.previous': 'Мурунку 14 күн', 'scheduling.next': 'Кийинки 14 күн',
    'scheduling.today': 'Бүгүн',
};
export const schedulingEn: Record<keyof typeof schedulingRu, string> = {
    'scheduling.transferHint': 'The home branch will change. The regular schedule moves to the new branch from today, within its opening hours. Client bookings stay at the old branch: after the transfer we list those left outside the schedule.',
    'scheduling.start': 'Start', 'scheduling.end': 'End',
    'scheduling.add': 'Add interval', 'scheduling.remove': 'Remove',
    'scheduling.work': 'Working hours', 'scheduling.breaks': 'Breaks',
    'scheduling.off': 'Day off', 'scheduling.closed': 'Closed',
    'scheduling.invalid': 'Check intervals: start before end, no overlaps, and breaks within working hours.',
    'scheduling.branchHint': 'Set opening hours for each day. Saving does not assign a new schedule to employees.',
    'scheduling.previous': 'Previous 14 days', 'scheduling.next': 'Next 14 days',
    'scheduling.today': 'Today',
};
