import type { DayOffCell, DayOffCellState, DayOffGroup, DayOffLogItem, DayOffOccupant } from '@shared-client/dayOff';

import { dashboardDaysOffEn } from '@/app/_components/i18n/dictionaries/dashboardDaysOff.en';
import { dashboardDaysOffKy } from '@/app/_components/i18n/dictionaries/dashboardDaysOff.ky';
import { dashboardDaysOffRu } from '@/app/_components/i18n/dictionaries/dashboardDaysOff.ru';
import { staffDaysOffEn } from '@/app/_components/i18n/dictionaries/staffDaysOff.en';
import { staffDaysOffKy } from '@/app/_components/i18n/dictionaries/staffDaysOff.ky';
import { staffDaysOffRu } from '@/app/_components/i18n/dictionaries/staffDaysOff.ru';
import {
    CELL_TONE,
    bookingLine,
    bookingsCountText,
    dayOffErrorText,
    groupTitle,
    isDayOffHidden,
    joinNames,
    logLine,
    manageDayOffErrorText,
    masterCellLines,
    occupantLabel,
    opensAtText,
    shiftWeek,
    weekDays,
} from '@/lib/dayOff/dayOffView';

const dictionaries = {
    ru: { ...staffDaysOffRu, ...dashboardDaysOffRu },
    ky: { ...staffDaysOffKy, ...dashboardDaysOffKy },
    en: { ...staffDaysOffEn, ...dashboardDaysOffEn },
} as Record<'ru' | 'ky' | 'en', Record<string, string>>;
const tFor = (locale: 'ru' | 'ky' | 'en') => (key: string) => {
    const value = dictionaries[locale][key];
    if (value === undefined) throw new Error(`missing ${locale} key ${key}`);
    return value;
};
const t = tFor('ru');

const occupant = (patch: Partial<DayOffOccupant> = {}): DayOffOccupant => ({
    staffId: 's2', name: 'Бека', kind: 'picked', branchId: 'b2', branchName: 'Филиал 2', forced: false, ...patch,
});
const cell = (state: DayOffCellState, patch: Partial<DayOffCell> = {}): DayOffCell => ({
    date: '2026-12-17', isoWeekday: 4, state, occupants: [], mine: null, bookingsCount: 0, canPick: false, canCancel: false, ...patch,
});
const twoBranches: DayOffGroup = {
    key: 'b1,b2', branches: [{ id: 'b1', name: 'Филиал 1' }, { id: 'b2', name: 'Филиал 2' }], via: [{ staffId: 's1', name: 'Айбек' }],
};
const oneBranch: DayOffGroup = { key: 'b1', branches: [{ id: 'b1', name: 'Филиал 1' }], via: [] };

describe('dictionaries', () => {
    it('carry the same keys in ru, ky and en', () => {
        const keys = Object.keys(dictionaries.ru).sort();
        expect(Object.keys(dictionaries.ky).sort()).toEqual(keys);
        expect(Object.keys(dictionaries.en).sort()).toEqual(keys);
    });
});

describe('masterCellLines', () => {
    it('labels every cell state', () => {
        const states: DayOffCellState[] = ['mine', 'free', 'taken', 'over_rule', 'not_working', 'frozen', 'not_open', 'past', 'has_bookings'];
        for (const state of states) {
            expect(masterCellLines(cell(state), t, 'ru', oneBranch)[0]).toBeTruthy();
            expect(CELL_TONE[state]).toBeTruthy();
        }
        expect(masterCellLines(cell('free'), t, 'ru', oneBranch)).toEqual(['Свободно']);
        expect(masterCellLines(cell('not_working'), t, 'ru', oneBranch)).toEqual(['Нерабочий день']);
        expect(masterCellLines(cell('past'), t, 'ru', oneBranch)).toEqual(['Прошло']);
        expect(masterCellLines(cell('frozen'), t, 'ru', oneBranch)).toEqual(['Неделя закрыта']);
        expect(masterCellLines(cell('taken'), t, 'ru', oneBranch)).toEqual(['Этот день уже занят.']);
        expect(masterCellLines(cell('not_open'), t, 'ru', oneBranch)).toEqual(['Выбор ещё не открыт']);
    });

    it('marks a day the manager set', () => {
        expect(masterCellLines(cell('mine', { mine: { claimId: 'c', source: 'self', forced: false } }), t, 'ru', oneBranch)).toEqual(['Мой выходной']);
        expect(masterCellLines(cell('mine', { mine: { claimId: 'c', source: 'manager', forced: true } }), t, 'ru', oneBranch))
            .toEqual(['Мой выходной', 'Назначено руководителем']);
    });

    it('names who took the day, with the branch only in a group of several branches', () => {
        expect(masterCellLines(cell('taken', { occupants: [occupant()] }), t, 'ru', twoBranches)).toEqual(['Выбрал: Бека (Филиал 2)']);
        expect(masterCellLines(cell('taken', { occupants: [occupant()] }), t, 'ru', oneBranch)).toEqual(['Выбрал: Бека']);
        expect(masterCellLines(cell('frozen', { occupants: [occupant({ kind: 'absence' })] }), t, 'ru', oneBranch)).toEqual(['Неделя закрыта', 'Отсутствует: Бека']);
        // The master's own card is never listed as an occupant.
        expect(masterCellLines(cell('frozen', { occupants: [occupant()] }), t, 'ru', oneBranch, 's2')).toEqual(['Неделя закрыта']);
    });

    it('shows a group overload with every occupant', () => {
        const lines = masterCellLines(cell('over_rule', { occupants: [occupant(), occupant({ staffId: 's3', name: 'Азамат', kind: 'fixed' })] }), t, 'ru', twoBranches);
        expect(lines).toEqual(['Перегрузка группы — решает руководитель', 'Выбрал: Бека (Филиал 2)', 'Выходной по графику: Азамат']);
    });

    it('counts own bookings with plural forms', () => {
        expect(masterCellLines(cell('has_bookings', { bookingsCount: 2 }), t, 'ru', oneBranch)).toEqual(['Есть записи', 'На этот день 2 записи']);
        expect(bookingsCountText(1, t, 'ru')).toBe('На этот день 1 запись');
        expect(bookingsCountText(5, t, 'ru')).toBe('На этот день 5 записей');
        expect(bookingsCountText(1, tFor('en'), 'en')).toBe('1 booking on this day');
        expect(bookingsCountText(3, tFor('ky'), 'ky')).toBe('Бул күнгө 3 жазылуу бар');
    });
});

describe('occupantLabel', () => {
    it('never shows the absence reason', () => {
        const label = occupantLabel({ ...occupant({ kind: 'absence' }), reason: 'больничный' } as DayOffOccupant, t, true);
        expect(label).toBe('Отсутствует: Бека');
    });
    it('labels a regular day off and an assigned one', () => {
        expect(occupantLabel(occupant({ kind: 'fixed' }), t, true)).toBe('Выходной по графику: Бека');
        expect(occupantLabel(occupant({ kind: 'assigned', branchName: null }), t, true)).toBe('Выходной: Бека');
        expect(occupantLabel(occupant({ kind: 'assigned' }), t, true)).toBe('Выходной: Бека (Филиал 2)');
        expect(occupantLabel(occupant({ kind: 'assigned' }), t, false)).toBe('Выходной: Бека');
    });
});

describe('isDayOffHidden', () => {
    it('hides on the deployment flag and the business switch only', () => {
        expect(isDayOffHidden({ ok: false, status: 503, error: 'service_unavailable' })).toBe(true);
        expect(isDayOffHidden({ ok: false, status: 403, error: 'day_off_disabled' })).toBe(true);
        expect(isDayOffHidden({ ok: false, status: 503, error: 'day_off_busy' })).toBe(false);
        expect(isDayOffHidden({ ok: false, status: 403, error: 'day_off_mode_fixed' })).toBe(false);
        expect(isDayOffHidden({ ok: false, status: 403, error: 'forbidden' })).toBe(false);
        expect(isDayOffHidden({ ok: true, status: 200 })).toBe(false);
    });
});

describe('groups and names', () => {
    it('builds «Филиалы … — общий выходной (через …)»', () => {
        expect(groupTitle(twoBranches, t)).toEqual({ title: 'Филиалы Филиал 1 и Филиал 2 — общий выходной', via: 'через Айбек' });
        expect(groupTitle(oneBranch, t)).toEqual({ title: 'Филиал Филиал 1', via: null });
        expect(groupTitle(twoBranches, tFor('ky')).title).toBe('Филиал 1 жана Филиал 2 филиалдары — жалпы дем алыш');
    });
    it('joins names', () => {
        expect(joinNames([], t)).toBe('');
        expect(joinNames(['A'], t)).toBe('A');
        expect(joinNames(['A', 'B', 'C'], t)).toBe('A, B и C');
    });
});

describe('dates', () => {
    it('formats the opening in the business zone', () => {
        // Monday 14 Dec 2026 10:00 Asia/Bishkek = 04:00 UTC.
        expect(opensAtText('2026-12-14T04:00:00Z', 'Asia/Bishkek', t, 'ru')).toBe('Выбор откроется пн, 14 декабря в 10:00');
    });
    it('lists a booking as time range, service and client', () => {
        expect(bookingLine({ id: 'b', startAt: '2026-12-17T04:00:00Z', endAt: '2026-12-17T05:00:00Z', serviceName: 'Стрижка', clientName: null }, 'Asia/Bishkek'))
            .toBe('10:00–11:00 · Стрижка');
    });
    it('walks weeks', () => {
        expect(weekDays('2026-12-14')).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
        expect(shiftWeek('2026-12-14', -1)).toBe('2026-12-07');
    });
});

describe('error texts', () => {
    it('come from the dictionary by code, the server text only for unknown codes', () => {
        expect(dayOffErrorText({ error: 'day_off_quota', message: 'x', details: { used: 2, quota: 2 } }, t, 'ru', 'Asia/Bishkek')).toBe('На этой неделе выходные уже выбраны: 2 из 2.');
        expect(dayOffErrorText({ error: 'day_off_not_open', message: 'x' }, t, 'ru', 'Asia/Bishkek')).toBe('Выбор ещё не открыт');
        expect(dayOffErrorText({ error: 'day_off_disabled', message: 'x' }, tFor('en'), 'en', 'Asia/Bishkek')).toBeTruthy();
        expect(dayOffErrorText({ error: 'new_code', message: 'Сервер' }, t, 'ru', 'Asia/Bishkek')).toBe('Сервер');
        expect(dayOffErrorText({ error: 'new_code', message: '' }, t, 'ru', 'Asia/Bishkek')).toBe('Не удалось сохранить выходной. Попробуйте ещё раз.');
        expect(manageDayOffErrorText({ error: 'forbidden', message: 'x' }, t, 'ru', 'Asia/Bishkek')).toBe('Нет доступа к выходным этого бизнеса');
        expect(manageDayOffErrorText({ error: 'day_off_not_working_day', message: 'x' }, t, 'ru', 'Asia/Bishkek')).toBe('В этот день мастер не работает по графику.');
        expect(manageDayOffErrorText({ error: 'day_off_frozen', message: 'x' }, t, 'ru', 'Asia/Bishkek')).toBe('Эта неделя уже закрыта. Изменить выходной может только руководитель.');
    });
});

describe('logLine', () => {
    const item = (action: DayOffLogItem['action'], patch: Partial<DayOffLogItem> = {}): DayOffLogItem => ({
        id: 1, at: '2026-12-09T05:00:00Z', action, staffId: 's1', staffName: 'Айбек', day: '2026-12-17',
        actorName: 'Владелец', actorIsManager: true, frozen: false, forced: false, ...patch,
    });
    it('has a line for every action in every locale', () => {
        const actions: DayOffLogItem['action'][] = ['picked', 'assigned', 'cancelled', 'released', 'auto_released', 'kept_over_rule',
            'absence_over_rule', 'mode_changed', 'quota_changed', 'settings_changed'];
        for (const locale of ['ru', 'ky', 'en'] as const) {
            for (const action of actions) expect(logLine(item(action), tFor(locale), locale)).not.toMatch(/[{}]/);
        }
        expect(logLine(item('picked'), t, 'ru')).toBe('Айбек выбрал(а) чт, 17 декабря');
        expect(logLine(item('auto_released', { actorName: null }), t, 'ru')).toBe('Выходной Айбек чт, 17 декабря снят: сотрудник отключён');
        expect(logLine(item('settings_changed', { actorName: null, staffName: null, day: null }), t, 'ru')).toBe('Система изменил(а) настройки выходных');
    });
});
