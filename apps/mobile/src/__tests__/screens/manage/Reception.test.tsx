/**
 * «Ресепшен» of the owner in the app (the website's /dashboard/reception, docs/RECEPTION_DESK.md): who is with whom now and how the day went, the tablets, and the
 * people who open the work screen on them.
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';
import type { DeskDay, DeskDayMaster } from '@shared-client/reception';

import { apiRequest } from '../../../lib/api';
import { resetCurrentBusiness } from '../../../screens/manage/currentBusiness';
import ManageReceptionScreen from '../../../screens/manage/reception/ManageReceptionScreen';
import ManageReceptionTabletsScreen from '../../../screens/manage/reception/ManageReceptionTabletsScreen';
import type { Reception } from '../../../screens/manage/reception/receptionApi';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/apiUrl', () => ({ getMobileApiUrl: () => 'https://kezek.vercel.app' }));
const mockConfirm = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));

let mockFocused = true;
const mockListeners = new Map<string, Set<() => void>>();
const mockNavigation = {
    navigate: jest.fn(), isFocused: () => mockFocused,
    addListener: (event: string, listener: () => void) => {
        const heard = mockListeners.get(event) ?? new Set();
        mockListeners.set(event, heard.add(listener));
        return () => heard.delete(listener);
    },
};
const mockRoute: { params: Record<string, unknown> } = { params: {} };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => mockRoute,
    // The first focus with the screen, the next ones when the test comes back to it.
    useFocusEffect: (effect: () => void) => jest.requireActual<typeof import('react')>('react').useEffect(() => { effect(); return mockNavigation.addListener('focus', effect) as () => void; }, [effect]),
}));

const api = jest.mocked(apiRequest);
const BASE = { bizId: 'biz-1', bizName: 'Салон', tz: 'Asia/Bishkek' };
const view: Reception = {
    enabled: true, time_zone: 'Asia/Bishkek',
    branches: [{ id: 'b1', name: 'Центр', people: [
        { user_id: 'u1', name: 'Эля', automatic: true, last_open_at: null }, { user_id: 'u2', name: 'Айгуль', automatic: false, last_open_at: '2026-12-24T05:00:00Z' },
    ] }],
    devices: [{ id: 'd1', name: 'У входа', branch_id: 'b1', connected_at: '2026-12-17T04:00:00Z', last_seen_at: '2026-12-25T04:00:00Z', expires_at: '2026-12-31T04:00:00Z', blocked: false, copied_at: null }],
    team: [{ user_id: 'u3', name: 'Бермет', branch_id: 'b1', owner: false }, { user_id: 'u4', name: 'Нурия', branch_id: 'b1', owner: false }, { user_id: 'own', name: 'Хозяйка', branch_id: null, owner: true }],
    without_account: 2, openings: [{ name: 'Айгуль', device_name: 'У входа', opened_at: '2026-12-24T05:00:00Z', until: '2026-12-24T05:12:00Z' }],
    log: [{ action: 'connected', at: '2026-12-17T04:00:00Z', actor_name: 'Хозяйка', target_name: null, device_name: 'У входа' }],
};
const none = { served: 0, unmarked: 0, ahead: 0, waiting: 0, no_show: 0, left: 0, removed: 0, expired: 0, ways: { online: 0, phone: 0, tablet: 0, master: 0, team: 0 } };
const master = (over: Partial<DeskDayMaster>): DeskDayMaster => ({
    id: 's1', name: 'Азиз', shift: 'open', shift_opened_at: '2026-12-25T03:00:00Z', shift_closed_at: null, work: [{ start_at: '2026-12-25T03:00:00Z', end_at: '2026-12-25T12:00:00Z' }],
    visits: [], gaps: [], work_min: 180, free_min: 0, now: { state: 'free', since: '2026-12-25T05:20:00Z', until: null }, counts: none, ...over,
});
const today: DeskDay = {
    day: '2026-12-25', today: '2026-12-25', time_zone: 'Asia/Bishkek', at: '2026-12-25T06:00:00Z', shifts: true, queue: true, claims: [],
    staff: [
        master({ id: 's3', name: 'Бек', shift: null, shift_opened_at: null, work: [], work_min: 0, now: { state: 'off' } }),
        master({
            visits: [{ start_at: '2026-12-25T03:00:00Z', end_at: '2026-12-25T04:00:00Z', queue: true }], gaps: [{ start_at: '2026-12-25T04:00:00Z', end_at: '2026-12-25T05:00:00Z' }],
            free_min: 100, counts: { ...none, served: 3, waiting: 1, no_show: 1, ways: { ...none.ways, tablet: 3, master: 1 } },
        }),
        master({ id: 's2', name: 'Эльмира', now: { state: 'queue', since: '2026-12-25T05:35:00Z', client_name: 'Айгуль' }, counts: { ...none, served: 1, ways: { ...none.ways, online: 1 } } }),
    ],
};

type Sent = { method: string; path: string; body: Record<string, unknown> | null; headers: Record<string, string> };
let sent: Sent[];
let overview: Reception | { enabled: false } | Error;
let day: DeskDay | Error;
/** The answer to a command, by the end of its path; everything else is «changed». */
let commands: Record<string, unknown>;
const refused = (status: number, error: string, message: string) => new ApiError(message, status, { ok: false, error, message });
const pass = (ms: number) => act(async () => { for (const step of [ms, 1, 1]) await jest.advanceTimersByTimeAsync(step); });
const show = async (element: React.ReactElement, params: Record<string, unknown> = BASE) => {
    mockRoute.params = params;
    render(<QueryClientProvider client={createTestQueryClient()}>{element}</QueryClientProvider>);
    await pass(0);
};
const press = async (id: string) => { fireEvent.press(screen.getByTestId(id)); await pass(0); };
const type = (id: string, value: string) => fireEvent.changeText(screen.getByTestId(id), value);
type TestNode = ReturnType<typeof screen.getByTestId>;
const textOf = (node: TestNode | string): string => (typeof node === 'string' ? node : node.children.map(textOf).filter(Boolean).join(' | '));
const text = (id: string) => textOf(screen.getByTestId(id));
const paths = (part: string) => sent.filter(({ path }) => path.includes(part)).map(({ path }) => path);
const changes = () => sent.filter(({ method, path }) => method !== 'GET' && path.startsWith('/api/dashboard/reception')).map(({ method, path, body }) => [method, path.replace('/api/dashboard/reception', ''), body]);
const tell = async (event: 'focus' | 'blur') => { mockFocused = event === 'focus'; await act(async () => { mockListeners.get(event)?.forEach((listener) => listener()); }); await pass(0); };

beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-25T06:00:00Z') });
    resetCurrentBusiness();
    mockFocused = true;
    mockListeners.clear();
    mockNavigation.navigate.mockReset();
    mockConfirm.mockReset().mockResolvedValue(true);
    sent = [];
    overview = view;
    day = today;
    commands = {};
    api.mockReset().mockImplementation((async (path: string, options: RequestInit = {}) => {
        const method = options.method ?? 'GET';
        sent.push({ method, path, body: options.body ? JSON.parse(String(options.body)) as Record<string, unknown> : null, headers: (options.headers ?? {}) as Record<string, string> });
        const answer = path.includes('/reception/day') ? day : path.startsWith('/api/dashboard/reception?') ? overview
            : commands[Object.keys(commands).find((end) => path.endsWith(end)) ?? ''] ?? { changed: true };
        if (answer instanceof Error) throw answer;
        return { ok: true, data: answer };
    }) as typeof apiRequest);
});
afterEach(() => { jest.useRealTimers(); });

describe('the day', () => {
    it('says who is with whom; whoever is not at work today comes last and has no card of the day', async () => {
        await show(<ManageReceptionScreen />);
        expect(['s1', 's2', 's3'].map((id) => text(`reception-now-${id}`))).toEqual(['Азиз | Без клиента 40 мин', 'Эльмира | С клиентом: Айгуль, 25 мин', 'Бек | Сегодня не работает']);
        expect(text('reception-now')).toMatch(/Данные на 12:00.*Азиз.*Эльмира.*Бек/);
        expect(text('reception-master-s1')).toBe('Азиз | Смена с 09:00 | 09:00 | 12:00 | Приняты: 3 · ждут в очереди: 1 · не подошли: 1 | Откуда: через планшет 3, добавил мастер 1 | Без клиентов 1 ч 40 мин из 3 ч: 10:00–11:00');
        expect(screen.queryByTestId('reception-master-s3')).toBeNull();
        expect(['served', 'tablet', 'missed', 'free'].map((key) => screen.getByTestId(`reception-total-${key}`).props.accessibilityLabel)).toEqual(['Приняты, 4', 'Через планшет, 3', 'Не подошли, 1', 'Без клиентов, 1 ч 40 мин']);
        // The line of the day is drawn; its words stand under it.
        expect(screen.queryAllByTestId('reception-ribbon', { includeHiddenElements: true }).length).toBe(2);
        expect(screen.queryAllByTestId('reception-ribbon')).toHaveLength(0);
    });

    it('is only read: the business and the branch are named, and the business opened on the website stays open there', async () => {
        await show(<ManageReceptionScreen />);
        expect(sent.map(({ method, path }) => [method, path])).toEqual([['GET', '/api/dashboard/reception?biz_id=biz-1'], ['GET', '/api/dashboard/reception/day?branch_id=b1']]);
    });

    it('today is read again every half a minute while the screen is in front, and at once on the way back to it', async () => {
        await show(<ManageReceptionScreen />);
        await pass(30_000);
        expect(paths('/day')).toHaveLength(2);
        await tell('blur');
        await pass(90_000);
        expect(paths('/day')).toHaveLength(2);
        await tell('focus');
        expect(paths('/day')).toHaveLength(3);
        expect(paths('?biz_id=')).toHaveLength(1);
    });

    it('without an answer the last one stays with its time; what was never read is not shown as an empty day', async () => {
        await show(<ManageReceptionScreen />);
        day = new ApiError('offline');
        await pass(30_000);
        expect(screen.getByText('Нет связи, данные на 12:00. Пробуем снова сами.')).toBeTruthy();
        expect(text('reception-now')).toContain('Азиз');
        await press('reception-date-prev');
        expect(screen.getByText('Не удалось загрузить день. Проверьте интернет и попробуйте ещё раз.')).toBeTruthy();
        expect(screen.queryByTestId('reception-masters')).toBeNull();
        day = { ...today, day: '2026-12-24', staff: [master({ now: null, shift: 'closed', shift_opened_at: '2026-12-24T03:05:00Z', shift_closed_at: '2026-12-24T12:10:00Z' })] };
        await press('reception-day-failed-retry');
        expect(text('reception-master-s1')).toContain('Смена 09:05–18:10');
        expect(screen.queryByTestId('reception-now')).toBeNull();
    });

    it('a past day is asked for by its date and not again; tomorrow cannot be opened', async () => {
        await show(<ManageReceptionScreen />);
        expect((screen.getByTestId('reception-date-next').props.accessibilityState as { disabled?: boolean }).disabled).toBe(true);
        day = { ...today, day: '2026-12-24', staff: [] };
        await press('reception-date-prev');
        expect(screen.getByText('В этот день здесь никто не работал.')).toBeTruthy();
        await pass(120_000);
        expect(paths('/day')).toEqual(['/api/dashboard/reception/day?branch_id=b1', '/api/dashboard/reception/day?branch_id=b1&day=2026-12-24']);
        day = today;
        await press('reception-date-next');
        expect(paths('/day').at(-1)).toBe('/api/dashboard/reception/day?branch_id=b1');
        expect(screen.getByTestId('reception-now')).toBeTruthy();
    });

    it('«Я у мастера» against a closed place is told first', async () => {
        day = { ...today, claims: [{ entry_id: 'e1', status: 'skipped', closed_at: '2026-12-25T05:20:00Z', said_at: '2026-12-25T05:31:00Z', staff_name: 'Азиз', tablet: true, called: false, client_name: 'Айгуль' }] };
        await show(<ManageReceptionScreen />);
        expect(text('reception-claims')).toContain('Айгуль · мастер Азиз | В 11:20 отметили «Не подошёл», в 11:31 клиент сообщил, что он у мастера. Клиента не вызывали.');
        expect(text('manage-reception')).toMatch(/Я у мастера.*Сейчас.*За день/);
    });

    it('another branch, and where the queue is switched on', async () => {
        overview = { ...view, branches: [...view.branches, { id: 'b2', name: 'Юг', people: [] }] };
        day = { ...today, queue: false, staff: [] };
        await show(<ManageReceptionScreen />);
        await act(async () => { fireEvent.press(within(screen.getByTestId('reception-branches')).getByText('Юг')); });
        await pass(0);
        expect(paths('/day').at(-1)).toBe('/api/dashboard/reception/day?branch_id=b2');
        expect(screen.getByText('Живая очередь выключена: встать в неё на планшете нельзя.')).toBeTruthy();
        await press('reception-queue-settings');
        expect(mockNavigation.navigate).toHaveBeenCalledWith('ManageSettings', BASE);
    });

    it('without a tablet it begins with how to connect one', async () => {
        overview = { ...view, devices: [] };
        await show(<ManageReceptionScreen />);
        await press('reception-connect');
        await press('reception-tablets');
        expect(mockNavigation.navigate.mock.calls).toEqual([['ManageReceptionTablets', { ...BASE, connect: true }], ['ManageReceptionTablets', { ...BASE, connect: false }]]);
    });

    it('a business without the reception hears so; a failure is a failure', async () => {
        overview = { enabled: false };
        await show(<ManageReceptionScreen />);
        expect(screen.getByText('Ресепшен выключен')).toBeTruthy();
        expect(paths('/day')).toEqual([]);
        screen.unmount();
        overview = new ApiError('offline');
        await show(<ManageReceptionScreen />);
        expect(screen.getByText('Не удалось загрузить «Ресепшен»')).toBeTruthy();
    });
});

describe('the tablets and the people', () => {
    const open = (connect = false) => show(<ManageReceptionTabletsScreen />, { ...BASE, connect });

    it('the owner sees the code checked before the tablet is connected to a named branch; the command names its business', async () => {
        commands = { preview: { created_at: '2026-12-25T05:58:00Z' }, approve: { approved: true } };
        await open(true);
        expect(text('reception-connect-form')).toContain('kezek.vercel.app/reception');
        type('reception-code', ' nn4p ye9a ');
        type('reception-name', 'У кассы');
        await press('reception-check');
        expect(screen.getByText('Новый планшет ждёт подключения с 25 дек. • 11:58. Подключить его к филиалу «Центр»?')).toBeTruthy();
        // Another code is another tablet: it is checked again.
        type('reception-code', 'nn4p ye9b');
        expect(screen.queryByTestId('reception-approve')).toBeNull();
        await press('reception-check');
        await press('reception-approve');
        expect(changes()).toEqual([
            ['POST', '/pairing/preview', { code: 'nn4p ye9a' }], ['POST', '/pairing/preview', { code: 'nn4p ye9b' }],
            ['POST', '/pairing/approve', { code: 'nn4p ye9b', branch_id: 'b1', name: 'У кассы' }],
        ]);
        expect(sent.find(({ path }) => path.endsWith('preview'))?.headers).toMatchObject({ 'X-Kezek-Biz-Id': 'biz-1' });
        expect(sent.findIndex(({ path }) => path === '/me/current-business')).toBeLessThan(sent.findIndex(({ path }) => path.endsWith('preview')));
        // The tablet takes its key a few seconds later, and only then is it in the list.
        expect(screen.getByText('Готово: планшет откроется сам через несколько секунд.')).toBeTruthy();
        const read = paths('?biz_id=').length;
        await pass(13_000);
        expect(paths('?biz_id=')).toHaveLength(read + 3);
    });

    it('a refusal stands in the form in the words of the server, and nothing is connected', async () => {
        commands = { preview: refused(404, 'desk_code', 'Такого кода нет. Проверьте его на планшете.') };
        await open(true);
        type('reception-code', 'WRONG');
        type('reception-name', 'У кассы');
        await press('reception-check');
        expect(text('reception-connect-form')).toContain('Такого кода нет. Проверьте его на планшете.');
        expect(screen.queryByTestId('reception-approve')).toBeNull();
    });

    it('where there are several branches, one has to be chosen', async () => {
        overview = { ...view, branches: [...view.branches, { id: 'b2', name: 'Юг', people: [] }] };
        await open(true);
        type('reception-code', 'nn4p ye9a');
        type('reception-name', 'У кассы');
        const locked = () => (screen.getByTestId('reception-check').props.accessibilityState as { disabled?: boolean }).disabled;
        expect(locked()).toBe(true);
        await act(async () => { fireEvent.press(within(screen.getByTestId('reception-branch')).getByText('Юг')); });
        expect(locked()).toBe(false);
    });

    it('a tablet is renamed, allowed again, and disconnected only after a question', async () => {
        overview = { ...view, devices: [{ ...view.devices[0], blocked: true }] };
        await open();
        expect(text('reception-device-d1')).toContain('У входа | Центр | на связи 25 дек. • 10:00 · подключён до 31 дек. • 10:00');
        await press('reception-unblock');
        await press('reception-rename');
        type('reception-rename-field', ' У зеркала ');
        await press('reception-rename-save');
        expect(screen.queryByTestId('reception-rename-field')).toBeNull();
        mockConfirm.mockResolvedValueOnce(false);
        await press('reception-disconnect');
        expect(mockConfirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Отключить планшет?', message: '«У входа» сразу перестанет работать. Чтобы вернуть его, понадобится новый код.', variant: 'danger' }));
        await press('reception-disconnect');
        expect(changes()).toEqual([
            ['PATCH', '/devices/d1', { action: 'unblock' }], ['PATCH', '/devices/d1', { action: 'rename', name: 'У зеркала' }], ['PATCH', '/devices/d1', { action: 'disconnect' }],
        ]);
    });

    it('a tablet whose key was used elsewhere says so and has nothing to press', async () => {
        overview = { ...view, devices: [{ ...view.devices[0], blocked: true, copied_at: '2026-12-25T05:00:00Z' }] };
        await open();
        expect(text('reception-device-d1')).toContain('Отключён 25 дек. • 11:00: его ключ использовали в другом месте.');
        expect(['reception-unblock', 'reception-rename', 'reception-disconnect'].map((id) => screen.queryByTestId(id))).toEqual([null, null, null]);
    });

    it('adds a person or all masters of the branch, and removes only whom the owner added', async () => {
        await open();
        // «Эля» is an administrator of the branch.
        expect(text('reception-people-b1')).toContain('Эля | администратор филиала');
        expect(screen.queryByTestId('reception-remove-u1')).toBeNull();
        await press('reception-add-b1');
        expect(screen.getByText('Хозяйка · это вы')).toBeTruthy();
        await press('reception-pick-own');
        await press('reception-add-b1');
        await press('reception-add-all');
        await press('reception-remove-u2');
        expect(changes()).toEqual([
            ['PUT', '/people', { branch_id: 'b1', user_ids: ['own'], on: true }], ['PUT', '/people', { branch_id: 'b1', user_ids: ['u3', 'u4'], on: true }],
            ['PUT', '/people', { branch_id: 'b1', user_ids: ['u2'], on: false }],
        ]);
        expect(screen.getByText(/^Без аккаунта: 2\./)).toBeTruthy();
    });

    it('a refused change is told in the card where it was made', async () => {
        commands = { people: refused(400, 'desk_people', 'У этого человека нет работающей карточки.') };
        await open();
        await press('reception-add-b1');
        await press('reception-pick-u3');
        expect(text('reception-people-b1')).toContain('У этого человека нет работающей карточки.');
    });

    it('tells who opened the work screen, and what was changed', async () => {
        await open();
        expect(text('reception-openings')).not.toContain('Айгуль');
        await press('reception-openings-toggle');
        await press('reception-log-toggle');
        expect(text('reception-openings')).toContain('Айгуль | 24 дек. • 11:00–11:12 · У входа');
        expect(text('reception-log')).toContain('Планшет подключён | 17 дек. · У входа · Хозяйка');
    });
});
