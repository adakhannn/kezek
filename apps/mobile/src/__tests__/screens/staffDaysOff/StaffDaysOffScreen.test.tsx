/**
 * «Выходные» of the master (day-off SPEC v3, CONTRACT §4–§9): states of the days, pick / cancel, the window,
 * the read-only modes, the refusal codes and the calm states of a server or business without the feature.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import type { DayOffCellState } from '@shared-client/dayOff';

import { LanguageProvider } from '../../../i18n';
import { setRequestLocale } from '../../../i18n/locale';
import { LOCALE_STORAGE_KEY } from '../../../i18n/localeStorage';
import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import StaffDaysOffScreen from '../../../screens/staffDaysOff/StaffDaysOffScreen';
import { CELL_LOOK, cellView } from '../../../screens/staffDaysOff/dayOffCells';
import { createTranslate } from '../../../i18n';
import { staffCard, staffCardsQuery } from '../../staffCards';
import { holdDate } from '../../heldDate';
import { createTestQueryClient } from '../../testQueryClient';
import { W, W1, cell, dayOf, httpError, masterBoard, occupant, week, window } from '../dayOffFixtures';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'test-user-id' } }) }));
const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> | undefined;
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
    useRoute: () => ({ params: mockParams }),
}));
const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

// The «now» of the boards (dayOffFixtures).
holdDate('2026-12-15T06:00:00Z');

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const from = supabase.from as jest.Mock;
const t = createTranslate('ru');
const TWO_CARDS = [
    staffCard({ id: 'staff-1', biz_id: 'biz-1', business: { id: 'biz-1', name: 'Low Fade', tz: 'Asia/Bishkek' } }),
    staffCard({ id: 'staff-9', biz_id: 'biz-9', created_at: '2026-02-01T00:00:00Z', business: { id: 'biz-9', name: 'Second', tz: 'Asia/Bishkek' } }),
];

function mockCards(cards = [TWO_CARDS[0]]) {
    from.mockImplementation((table: string) => {
        if (table === 'staff') return staffCardsQuery(cards);
        throw new Error(`unexpected table ${table}`);
    });
}

type Handler = (endpoint: string, options?: RequestInit) => unknown;
function mockApi(handler: Handler) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        const result = handler(endpoint, options);
        if (result instanceof Error) throw result;
        return result as never;
    });
}

const renderScreen = (withLanguage = false) => render(
    <QueryClientProvider client={createTestQueryClient()}>
        {withLanguage ? <LanguageProvider><StaffDaysOffScreen /></LanguageProvider> : <StaffDaysOffScreen />}
    </QueryClientProvider>,
);

const row = (date: string) => screen.findByTestId(`days-off-day-${date}`, {}, { timeout: 5000 });

beforeEach(() => {
    jest.clearAllMocks();
    mockParams = undefined;
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    mockCards();
});

describe('cell states', () => {
    const states = Object.keys(CELL_LOOK) as DayOffCellState[];

    test('every state has an icon and a label in ru, ky and en', () => {
        expect(states.sort()).toEqual(['free', 'frozen', 'has_bookings', 'mine', 'not_open', 'not_working', 'over_rule', 'past', 'taken'].sort());
        for (const locale of ['ru', 'ky', 'en'] as const) {
            const translate = createTranslate(locale);
            for (const state of states) {
                const view = cellView(cell(dayOf(W1, 0), state), week(W1, ['free']), 'staff-1', translate);
                expect(view.icon).toBeTruthy();
                expect(view.lines.length).toBeGreaterThan(0);
                expect(view.lines.join(' ')).not.toMatch(/staffDaysOff\./);
            }
        }
    });

    test('colleagues are named by kind; the branch only when the group has several; never a reason', () => {
        const twoBranches = week(W1, ['free'], { group: { key: 'a,b', branches: [{ id: 'br-1', name: 'Центр' }, { id: 'br-2', name: 'Юг' }], via: [] } });
        const taken = (kind: 'picked' | 'assigned' | 'absence' | 'fixed', group = twoBranches) =>
            cellView(cell(dayOf(W1, 0), 'taken', { occupants: [occupant({ kind, name: 'Айбек' })] }), group, 'staff-1', t).lines;
        expect(taken('picked')).toEqual(['Выбрал: Айбек (Юг)']);
        expect(taken('picked', week(W1, ['free']))).toEqual(['Выбрал: Айбек']);
        expect(taken('assigned')).toEqual(['Выходной: Айбек (Юг)']);
        expect(taken('absence')).toEqual(['Не работает: Айбек']);
        expect(taken('fixed')).toEqual(['Выходной по графику: Айбек']);
        // An over-full group (2+ occupants) is the manager's: both names follow the note.
        const over = cellView(cell(dayOf(W1, 0), 'over_rule', { occupants: [occupant({ name: 'А' }), occupant({ staffId: 's3', name: 'Б', kind: 'fixed' })] }), week(W1, ['free']), 'staff-1', t);
        expect(over.lines).toEqual(['Перегрузка группы — решает руководитель', 'Выбрал: А', 'Выходной по графику: Б']);
        // The master's own claim, set by the manager.
        const mine = cellView(cell(dayOf(W1, 0), 'mine', { mine: { claimId: 'c', source: 'manager', forced: false }, canCancel: true, occupants: [occupant({ staffId: 'staff-1' })] }), week(W1, ['free']), 'staff-1', t);
        expect(mine).toEqual(expect.objectContaining({ action: 'cancel', lines: ['Мой выходной', 'Назначено руководителем'] }));
        // A day with bookings counts them (plural) and opens the hint.
        const booked = cellView(cell(dayOf(W1, 0), 'has_bookings', { bookingsCount: 3 }), week(W1, ['free']), 'staff-1', t);
        expect(booked).toEqual(expect.objectContaining({ action: 'bookings', lines: ['Есть записи', 'На этот день 3 записи'] }));
    });
});

describe('StaffDaysOffScreen', () => {
    test('next week first with the quota and the window; this week read-only; colleagues on their days', async () => {
        const next = week(W1, ['free', 'taken', 'mine', 'has_bookings', 'free', 'free', 'not_working'], { used: 1 }, {
            1: { occupants: [occupant({ kind: 'absence', name: 'Айбек' })] },
            2: { mine: { claimId: 'claim-1', source: 'self', forced: false }, canCancel: true },
            3: { bookingsCount: 2 },
        });
        mockApi((endpoint, options) => {
            expect(endpoint).toBe('/api/staff/me/days-off');
            expect(options?.headers).toEqual({ 'x-kezek-staff-id': 'staff-1' });
            return { ok: true, data: masterBoard({}, next) };
        });

        renderScreen();

        expect(within(await row(dayOf(W1, 0))).getByText('Свободно')).toBeTruthy();
        expect(screen.getByText('Выбрано 1 из 1')).toBeTruthy();
        expect(screen.getByText('Выбрать и изменить можно до конца воскресенья')).toBeTruthy();
        expect(screen.getByText('Следующая неделя')).toBeTruthy();
        expect(screen.getByText('Эта неделя')).toBeTruthy();
        expect(within(screen.getByTestId(`days-off-day-${dayOf(W1, 1)}`)).getByText('Не работает: Айбек')).toBeTruthy();
        expect(within(screen.getByTestId(`days-off-day-${dayOf(W1, 2)}`)).getByText('Мой выходной')).toBeTruthy();
        expect(screen.getByText(/Чтобы поменять день, отмените этот/)).toBeTruthy();
        expect(within(screen.getByTestId(`days-off-day-${dayOf(W1, 3)}`)).getByText('Есть записи\nНа этот день 2 записи')).toBeTruthy();
        expect(within(screen.getByTestId(`days-off-day-${dayOf(W, 1)}`)).getByText('Неделя закрыта')).toBeTruthy();
        // A frozen day is not a button.
        expect(screen.getByTestId(`days-off-day-${dayOf(W, 1)}`).props.accessibilityRole).toBeUndefined();
    });

    test('picking a free day asks first, posts the date and re-reads the board', async () => {
        let board = masterBoard();
        mockApi((endpoint, options) => {
            if (options?.method === 'POST') {
                expect(endpoint).toBe('/api/staff/me/days-off');
                expect(JSON.parse(String(options.body))).toEqual({ date: dayOf(W1, 0) });
                board = masterBoard({}, week(W1, ['mine', 'taken', 'taken', 'taken', 'taken', 'taken', 'not_working'], { used: 1 }, { 0: { mine: { claimId: 'c1', source: 'self', forced: false }, canCancel: true } }));
                return { ok: true, data: { claimId: 'c1', date: dayOf(W1, 0), repeat: false, forced: false, frozen: false, groupBranchIds: ['br-1'] } };
            }
            return { ok: true, data: board };
        });
        mockConfirm.mockResolvedValue(true);

        renderScreen();
        fireEvent.press(await row(dayOf(W1, 0)));

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Выходной ваш: Пн, 21 дек.', 'success'));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Выходной Пн, 21 дек.',
            message: 'Онлайн-запись к вам на этот день закроется. Отменить можно до конца воскресенья.',
            confirmLabel: 'Взять выходной',
        }));
        expect(await within(await row(dayOf(W1, 0))).findByText('Мой выходной')).toBeTruthy();
    });

    test('declining the question sends nothing', async () => {
        mockApi(() => ({ ok: true, data: masterBoard() }));
        mockConfirm.mockResolvedValue(false);
        renderScreen();
        fireEvent.press(await row(dayOf(W1, 0)));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
        expect(api.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
    });

    test('cancelling my day warns about the colleague and posts to the claim', async () => {
        const next = week(W1, ['mine', 'free', 'free', 'free', 'free', 'free', 'not_working'], { used: 1 }, { 0: { mine: { claimId: 'claim-7', source: 'self', forced: false }, canCancel: true } });
        mockApi((endpoint, options) => {
            if (options?.method === 'POST') {
                expect(endpoint).toBe('/api/staff/me/days-off/claim-7/cancel');
                return { ok: true, data: { claimId: 'claim-7', date: dayOf(W1, 0) } };
            }
            return { ok: true, data: masterBoard({}, next) };
        });
        mockConfirm.mockResolvedValue(true);

        renderScreen();
        fireEvent.press(await row(dayOf(W1, 0)));

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Выходной Пн, 21 дек. отменён', 'success'));
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
            title: 'Отменить выходной Пн, 21 дек.?',
            message: 'Чтобы поменять день, отмените этот и выберите другой. Освободившийся день может занять коллега.',
            variant: 'danger',
        }));
    });

    test('409 day_off_taken: a toast with the colleague and a fresh board', async () => {
        let reads = 0;
        mockApi((_endpoint, options) => {
            if (options?.method === 'POST') return httpError(409, 'day_off_taken', { occupants: [occupant({ name: 'Айбек' })] });
            reads += 1;
            return { ok: true, data: masterBoard() };
        });
        mockConfirm.mockResolvedValue(true);

        renderScreen();
        fireEvent.press(await row(dayOf(W1, 0)));

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Этот день только что занял(а) Айбек', 'warning'));
        await waitFor(() => expect(reads).toBe(2));
    });

    test('409 day_off_has_bookings: the bookings of that day in a sheet with the hint', async () => {
        mockApi((_endpoint, options) => (options?.method === 'POST'
            ? httpError(409, 'day_off_has_bookings', { bookings: [
                { id: 'b1', startAt: '2026-12-21T04:00:00Z', endAt: '2026-12-21T05:00:00Z', serviceName: 'Стрижка', clientName: 'Нурлан' },
                { id: 'b2', startAt: '2026-12-21T08:30:00Z', endAt: '2026-12-21T09:00:00Z', serviceName: null, clientName: null },
            ] })
            : { ok: true, data: masterBoard() }));
        mockConfirm.mockResolvedValue(true);

        renderScreen();
        fireEvent.press(await row(dayOf(W1, 0)));

        expect(await screen.findByText('10:00–11:00 · Стрижка · Нурлан')).toBeTruthy();
        expect(screen.getByText('14:30–15:00')).toBeTruthy();
        expect(screen.getByText('На этот день 2 записи')).toBeTruthy();
        expect(screen.getByText('Попросите руководителя перенести записи, затем выберите день.')).toBeTruthy();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    test.each([
        ['day_off_frozen', 409, { freezesAt: '2026-12-21T18:00:00Z' }, 'Эта неделя уже закрыта. Изменить выходной может только руководитель.'],
        ['day_off_not_open', 409, { opensAt: '2026-12-21T04:00:00Z' }, 'Выбор на эту неделю откроется 21 дек. в 10:00.'],
        ['day_off_quota', 409, { quota: 1, used: 1, weekStart: W1 }, 'На этой неделе выходные уже выбраны: 1 из 1.'],
        ['day_off_not_working_day', 409, { source: 'week' }, 'В этот день вы не работаете по графику.'],
        ['day_off_mode_fixed', 403, { mode: 'fixed', quota: 1 }, 'Ваши выходные задаёт руководитель.'],
        ['day_off_past', 409, {}, 'Этот день уже прошёл.'],
        ['day_off_stale', 409, {}, 'График только что изменился. Обновите экран и попробуйте снова.'],
        ['day_off_busy', 503, {}, 'Сейчас много запросов. Повторите через несколько секунд.'],
        ['internal', 500, {}, 'server text'],
    ])('a refused pick (%s) shows its text and re-reads the board', async (code, status, details, text) => {
        let reads = 0;
        mockApi((_endpoint, options) => {
            if (options?.method === 'POST') return httpError(status, code, details);
            reads += 1;
            return { ok: true, data: masterBoard() };
        });
        mockConfirm.mockResolvedValue(true);

        renderScreen();
        fireEvent.press(await row(dayOf(W1, 0)));

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(text, 'error'));
        await waitFor(() => expect(reads).toBe(2));
    });

    test('before the opening: «Выбор откроется …» and the days of next week are not buttons', async () => {
        const next = week(W1, ['not_open', 'not_open', 'not_open', 'not_open', 'not_open', 'not_open', 'not_working'], { editable: false });
        mockApi(() => ({ ok: true, data: masterBoard({ window: window({ isOpen: false, opensAt: '2026-12-14T04:00:00Z' }) }, next) }));
        renderScreen();
        expect(within(await row(dayOf(W1, 0))).getByText('Выбор ещё не открыт')).toBeTruthy();
        expect(screen.getByText('Выбор откроется 14 дек. в 10:00')).toBeTruthy();
        expect(screen.getByTestId(`days-off-day-${dayOf(W1, 0)}`).props.accessibilityRole).toBeUndefined();
    });

    test('«Постоянные» or a quota of 0: read-only, «Выходные задаёт руководитель»', async () => {
        const next = week(W1, ['taken', 'not_working', 'not_working', 'not_working', 'not_working', 'not_working', 'not_working'], {}, { 0: { occupants: [occupant()] } });
        mockApi(() => ({ ok: true, data: masterBoard({ mode: 'fixed' }, next) }));
        renderScreen();
        expect(await screen.findByText('Выходные задаёт руководитель', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText(/Выбрано/)).toBeNull();
    });

    test('a group of branches is named on top', async () => {
        const next = week(W1, ['free', 'free', 'free', 'free', 'free', 'free', 'free'], { group: { key: 'a,b', branches: [{ id: 'a', name: 'Центр' }, { id: 'b', name: 'Юг' }], via: [{ staffId: 's', name: 'Айбек' }] } });
        mockApi(() => ({ ok: true, data: masterBoard({}, next) }));
        renderScreen();
        expect(await screen.findByText('Общий выходной с филиалами: Центр, Юг', {}, { timeout: 5000 })).toBeTruthy();
    });

    test.each([
        [503, 'service_unavailable', 'staff-days-off-unavailable', 'Выбор выходных пока недоступен'],
        [403, 'day_off_disabled', 'staff-days-off-disabled', 'Выходные задаёт руководитель'],
    ])('%s %s is a calm state, never an error wall', async (status, code, testID, title) => {
        mockApi(() => httpError(status, code));
        renderScreen();
        expect(await screen.findByTestId(testID, {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.getByText(title)).toBeTruthy();
        expect(screen.queryByText('Повторить')).toBeNull();
    });

    test('another failure is an error with a retry (after the read itself retried twice)', async () => {
        mockApi(() => httpError(500, 'internal'));
        renderScreen();
        expect(await screen.findByText('Не удалось загрузить выходные', {}, { timeout: 12000 })).toBeTruthy();
        expect(screen.getByText('Повторить')).toBeTruthy();
        expect(api).toHaveBeenCalledTimes(3);
    }, 20000);

    test('a push link names the card: the board is read as that card', async () => {
        mockCards(TWO_CARDS);
        mockParams = { staffId: 'staff-9' };
        mockApi((_endpoint, options) => {
            expect(options?.headers).toEqual({ 'x-kezek-staff-id': 'staff-9' });
            return { ok: true, data: masterBoard() };
        });
        renderScreen();
        expect(await row(dayOf(W1, 0))).toBeTruthy();
        expect(screen.getByText('Second')).toBeTruthy();
    });

    describe('in Kyrgyz', () => {
        beforeEach(() => {
            (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => (key === LOCALE_STORAGE_KEY ? 'ky' : null));
            (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
        });
        afterEach(() => setRequestLocale('ru'));

        test('the days, the quota and colleagues speak Kyrgyz', async () => {
            const next = week(W1, ['free', 'taken', 'mine', 'free', 'free', 'free', 'not_working'], { used: 1 }, {
                1: { occupants: [occupant({ kind: 'absence', name: 'Айбек' })] },
                2: { mine: { claimId: 'c', source: 'self', forced: false }, canCancel: true },
            });
            mockApi(() => ({ ok: true, data: masterBoard({}, next) }));
            renderScreen(true);
            expect(within(await row(dayOf(W1, 0))).getByText('Бош')).toBeTruthy();
            expect(screen.getByText('Дш, 21-декабрь')).toBeTruthy();
            expect(screen.getByText('1 күндөн 1 тандалды')).toBeTruthy();
            expect(screen.getByText('Иштебейт: Айбек')).toBeTruthy();
            expect(screen.getByText('Менин дем алышым')).toBeTruthy();
            expect(screen.getByText('Кийинки жума')).toBeTruthy();
        });
    });
});
