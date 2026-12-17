import { closedDayPhrase, closedDayText, closedDaysNotices, closureOn, closureSentences, formatClosureDates, groupClosures, readBranchClosures, readClosedDay } from './branchClosures';

const NOW = new Date('2026-12-17T06:00:00Z');

describe('closures of a branch', () => {
    const periods = [
        { from: '2027-01-01', to: '2027-01-02', note: 'Holiday' },
        { from: '2027-01-03', to: '2027-01-05', note: null },
        { from: '2027-01-07', to: '2027-01-07', note: 'Repair' },
    ];

    it('counts closures that follow each other as one and keeps the words of the day', () => {
        expect(closureOn(periods, '2027-01-01')).toEqual({ until: '2027-01-05', note: 'Holiday' });
        expect(closureOn(periods, '2027-01-04')).toEqual({ until: '2027-01-05', note: null });
        expect(closureOn(periods, '2027-01-07')).toEqual({ until: '2027-01-07', note: 'Repair' });
    });

    it('is open on every other day and without closures', () => {
        for (const day of ['2026-12-31', '2027-01-06', '2027-01-08']) expect(closureOn(periods, day)).toBeNull();
        expect(closureOn(null, '2027-01-01')).toBeNull();
    });

    it('reads the answer of the API and leaves out what it cannot read', () => {
        const answer = readBranchClosures({ today: '2026-12-17', items: [
            { id: 'a', branchId: 'b1', branchName: 'Центр', from: '2027-01-01', to: '2027-01-02', note: ' Праздник ' },
            { id: 'b', branchId: 'b1', from: 'soon', to: '2027-01-02' }, null,
        ] });
        expect(answer).toEqual({ today: '2026-12-17', items: [{ id: 'a', branchId: 'b1', branchName: 'Центр', from: '2027-01-01', to: '2027-01-02', note: 'Праздник' }] });
        expect(readBranchClosures(null)).toEqual({ today: '', items: [] });
        expect(readClosedDay({ until: '2027-01-02', note: '' })).toEqual({ until: '2027-01-02', note: null });
        // An older server answers nothing about closures: the day is simply as it was.
        for (const value of [undefined, null, {}, { until: 5 }]) expect(readClosedDay(value)).toBeNull();
    });

    it('lists the same dates of several branches once', () => {
        const row = (id: string, branchId: string, from: string, to: string, note: string | null = null) => ({ id, branchId, branchName: branchId, from, to, note });
        const groups = groupClosures([row('1', 'b', '2027-01-05', '2027-01-05'), row('2', 'a', '2027-01-01', '2027-01-02'), row('3', 'b', '2027-01-01', '2027-01-02'), row('4', 'a', '2027-01-01', '2027-01-02', 'Repair')]);
        expect(groups.map((group) => group.ids)).toEqual([['2', '3'], ['4'], ['1']]);
        expect(groups[0].branches.map((branch) => branch.id)).toEqual(['a', 'b']);
    });

    it('tells a client once about every closure among the days to choose from', () => {
        const t = (key: string) => ({ 'branchClosed.today': 'today', 'branchClosed.on': 'on {date}', 'branchClosed.until': 'until {date}' })[key] ?? key;
        const day = (value: string, until?: string, note: string | null = null) => ({ day: value, closure: until ? { until, note } : null });
        expect(closedDaysNotices([day('2026-12-17', '2026-12-18', 'Repair'), day('2026-12-18', '2026-12-18'), day('2026-12-19'), day('2026-12-20', '2026-12-22'), day('2026-12-21', '2026-12-22'), day('2026-12-24', '2026-12-24')],
            '2026-12-17', 'ru', t, NOW)).toEqual([{ text: 'until 18 дек.', note: 'Repair' }, { text: 'on 20 дек. – 22 дек.', note: null }, { text: 'on 24 дек.', note: null }]);
        expect(closedDaysNotices([day('2026-12-17')], '2026-12-17', 'ru', t, NOW)).toEqual([]);
        expect(closedDayText({ until: '2026-12-17', note: null }, '2026-12-17', '2026-12-17', 'ru', t, NOW)).toBe('today');
    });

    it('never puts two full stops after a date or the words of the salon', () => {
        expect(closureSentences('Филиал закрыт 18 дек. – 20 дек.', 'Ремонт')).toBe('Филиал закрыт 18 дек. – 20 дек. Ремонт');
        expect(closureSentences('Филиал сегодня закрыт', 'Ремонт!', null, 'Звоните')).toBe('Филиал сегодня закрыт. Ремонт! Звоните');
        expect(closureSentences('Закрыто: 18 дек. – 20 дек..', 'Осталось решить: 3.')).toBe('Закрыто: 18 дек. – 20 дек. Осталось решить: 3.');
        expect(closureSentences('Открыто: 20 дек.. Записаться снова можно.')).toBe('Открыто: 20 дек. Записаться снова можно.');
        expect(closureSentences('Филиал закрыт', null)).toBe('Филиал закрыт');
        expect(closureSentences('Ждём вас...')).toBe('Ждём вас...');
    });

    it('says the dates as every visit date', () => {
        expect(formatClosureDates('2026-12-31', '2027-01-02', 'ru', NOW)).toBe('31 дек. – 2 янв. 2027');
        expect(formatClosureDates('2026-12-31', '2026-12-31', 'ky', NOW)).toBe('31-декабрь');
        const closed = { until: '2026-12-20', note: null };
        expect(closedDayPhrase(closed, '2026-12-18', '2026-12-17', 'ru', NOW)).toEqual({ key: 'branchClosed.until', date: '20 дек.' });
        expect(closedDayPhrase(closed, '2026-12-20', '2026-12-17', 'en', NOW)).toEqual({ key: 'branchClosed.on', date: 'Dec 20' });
        expect(closedDayPhrase(closed, '2026-12-20', '2026-12-20', 'ru', NOW)).toEqual({ key: 'branchClosed.today', date: '' });
    });
});
