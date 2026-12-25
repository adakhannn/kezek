import { closuresAheadNotices, isAllDay, weekHoursLines } from './branchHours';

const day = (start: string, end: string) => [{ start, end }];
const words: Record<string, string> = {
    'branchClosed.today': 'Филиал сегодня закрыт',
    'branchClosed.on': 'Филиал закрыт {date}',
    'branchClosed.until': 'Филиал закрыт по {date} включительно',
};
const t = (key: string) => words[key];

describe('weekHoursLines', () => {
    // 2026-12-25 is a Friday, 2026-12-27 a Sunday.
    const usual = { 1: day('09:00', '20:00'), 2: day('09:00', '20:00'), 3: day('09:00', '20:00'), 4: day('09:00', '20:00'), 5: day('09:00', '20:00'), 6: day('10:00', '18:00') };

    it('joins the days in a row that have the same hours, Monday first, a day without hours is a day off', () => {
        expect(weekHoursLines(usual, 'ru', '2026-12-25')).toEqual([
            { days: 'Пн–Пт', daily: false, hours: '09:00–20:00', allDay: false, today: true },
            { days: 'Сб', daily: false, hours: '10:00–18:00', allDay: false, today: false },
            { days: 'Вс', daily: false, hours: null, allDay: false, today: false },
        ]);
        expect(weekHoursLines(usual, 'en', '2026-12-27').map((line) => [line.days, line.today])).toEqual([['Mon–Fri', false], ['Sat', false], ['Sun', true]]);
        expect(weekHoursLines(usual, 'ky', '2026-12-26').map((line) => line.days)).toEqual(['Дш–Жм', 'Иш', 'Жк']);
    });

    it('does not join the same hours across another day', () => {
        const lines = weekHoursLines({ 1: day('09:00', '18:00'), 3: day('09:00', '18:00'), 4: day('09:00', '18:00') }, 'ru', '2026-12-25');
        expect(lines.map((line) => `${line.days} ${line.hours ?? '-'}`)).toEqual(['Пн 09:00–18:00', 'Вт -', 'Ср–Чт 09:00–18:00', 'Пт–Вс -']);
    });

    it('is one line for a week without differences, with the lunch break in it', () => {
        const hours = [{ start: '14:00', end: '18:00' }, { start: '09:00:00', end: '13:00:00' }];
        const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((weekday) => [weekday, hours]));
        expect(weekHoursLines(week, 'ru', '2026-12-25')).toEqual([{ days: 'Пн–Вс', daily: true, hours: '09:00–13:00, 14:00–18:00', allDay: false, today: true }]);
    });

    it('says nothing when there are no hours, and leaves out broken ones', () => {
        expect(weekHoursLines(null, 'ru', '2026-12-25')).toEqual([]);
        expect(weekHoursLines({}, 'ru', '2026-12-25')).toEqual([]);
        expect(weekHoursLines({ 1: [], 2: day('18:00', '09:00'), 3: day('x', 'y') }, 'ru', '2026-12-25')).toEqual([]);
        expect(weekHoursLines({ 1: day('00:00', '24:00') }, 'ru', '2026-12-25')[0].hours).toBe('00:00–24:00');
    });

    it('tells a day round the clock, saved as 00:00–23:59', () => {
        const lines = weekHoursLines({ 1: day('00:00:00', '23:59:00'), 2: day('00:00', '24:00'), 3: day('00:00', '22:00'), 4: day('01:00', '23:59') }, 'ru', '2026-12-25');
        expect(lines.map((line) => [line.days, line.allDay])).toEqual([['Пн', true], ['Вт', true], ['Ср', false], ['Чт', false], ['Пт–Вс', false]]);
        expect(isAllDay(undefined)).toBe(false);
        expect(isAllDay([])).toBe(false);
    });
});

describe('closuresAheadNotices', () => {
    const now = new Date('2026-12-25T06:00:00Z');

    it('names the closed dates of the next two weeks once each, joined when there is no open day between them', () => {
        expect(closuresAheadNotices([
            { from: '2026-12-31', to: '2027-01-01', note: 'С Новым годом!' },
            { from: '2027-01-02', to: '2027-01-03', note: null },
            { from: '2027-01-07', to: '2027-01-07', note: null },
            { from: '2027-02-01', to: '2027-02-05', note: null },
        ], '2026-12-25', 'ru', t, now)).toEqual([
            { text: 'Филиал закрыт 31 дек. – 3 янв. 2027', note: 'С Новым годом!' },
            { text: 'Филиал закрыт 7 янв. 2027', note: null },
        ]);
    });

    it('says today and until when for a branch that is closed now', () => {
        expect(closuresAheadNotices([{ from: '2026-12-20', to: '2026-12-25', note: null }], '2026-12-25', 'ru', t, now)).toEqual([{ text: 'Филиал сегодня закрыт', note: null }]);
        expect(closuresAheadNotices([{ from: '2026-12-20', to: '2026-12-28', note: null }], '2026-12-25', 'ru', t, now)[0].text).toBe('Филиал закрыт по 28 дек. включительно');
    });

    it('is empty without closures or once they are over', () => {
        expect(closuresAheadNotices(undefined, '2026-12-25', 'ru', t, now)).toEqual([]);
        expect(closuresAheadNotices([{ from: '2026-12-01', to: '2026-12-02', note: null }], '2026-12-25', 'ru', t, now)).toEqual([]);
    });
});
