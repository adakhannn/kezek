/**
 * What the QR of the salon's tablet opens in the app (docs/RECEPTION_DESK.md): a new person signs in, everybody presses one button and the tablet does the rest; the
 * team chooses the number that stands on the tablet. The same rules as the website's /q/<code>.
 */
import React from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@shared-client/api';
import type { PhonePerson, PhoneState } from '@shared-client/reception';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import DeskPhoneScreen from '../../../screens/reception/DeskPhoneScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));

let mockUser: string | null = 'user-1';
jest.mock('../../../navigation/NavigationSessionContext', () => ({
    useNavigationSession: () => ({ session: mockUser ? { user: { id: mockUser } } : null, hasSession: !!mockUser }),
}));

let mockFocused = true;
const mockListeners = new Map<string, Set<() => void>>();
const mockNavigation = {
    navigate: jest.fn(), replace: jest.fn(), isFocused: () => mockFocused,
    addListener: (event: string, listener: () => void) => {
        const heard = mockListeners.get(event) ?? new Set();
        mockListeners.set(event, heard.add(listener));
        return () => heard.delete(listener);
    },
};
let mockCode = 'ACDEFGHJKM';
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation, useRoute: () => ({ params: { code: mockCode } }) }));

const api = jest.mocked(apiRequest);
const CODE = 'ACDEFGHJKM';
const ROUTE = '/api/queue/desk';
const person = (over: Partial<PhonePerson> = {}): PhonePerson => ({ name: 'Айгуль', phone: true, team: false, numbers: null, opened: null, queued: null, booking: null, ...over });
type Ready = Extract<PhoneState, { status: 'ready' }>;
const ready = (over: Partial<Ready> = {}): Ready => ({
    status: 'ready', business_name: 'Салон', business_slug: 'salon', branch_name: 'Центр', device_name: 'У входа', time_zone: 'Asia/Bishkek', queue: true, masters: 2, busy: false, asleep: false, person: person(), ...over,
});
const QUEUED = { entry_id: 'e1', status: 'waiting', business_name: 'Салон', staff_name: 'Азиз', here: true };

type Sent = { method: string; path: string; body: Record<string, unknown> | null };
let sent: Sent[];
/** What the server says to the next questions, the last one again and again; a function decides about a press. */
let state: PhoneState;
let onPress: () => Promise<unknown>;
const refused = (status: number, error: string, message = `сервер: ${error}`) => () => Promise.reject(new ApiError(message, status, { ok: false, error, message }));
const asked = () => sent.filter(({ method }) => method === 'GET').length;
const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const node = () => <QueryClientProvider client={createTestQueryClient()}><DeskPhoneScreen /></QueryClientProvider>;
const show = async (first: PhoneState) => {
    state = first;
    const view = render(node());
    await pass(0);
    return view;
};
const press = async (id: string) => { fireEvent.press(screen.getByTestId(id)); await pass(0); };
const title = () => screen.getByTestId('desk-phone-title').props.children as string;
const disabled = (id: string) => (screen.getByTestId(id).props.accessibilityState as { disabled?: boolean }).disabled;
const tell = async (event: 'focus' | 'blur') => { await act(async () => { mockListeners.get(event)?.forEach((listener) => listener()); }); await pass(0); };

beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-25T06:00:00Z') });
    mockUser = 'user-1';
    mockCode = CODE;
    mockFocused = true;
    mockListeners.clear();
    mockNavigation.navigate.mockReset();
    mockNavigation.replace.mockReset();
    sent = [];
    onPress = async () => ({ ok: true, data: { opened: 'client' } });
    (supabase.from as jest.Mock).mockImplementation(() => {
        const row: Record<string, jest.Mock> = { maybeSingle: jest.fn(async () => ({ data: { phone: null }, error: null })) };
        for (const method of ['select', 'eq']) row[method] = jest.fn(() => row);
        return row;
    });
    api.mockReset();
    api.mockImplementation((async (path: string, init: { method?: string; body?: string } = {}) => {
        const method = init.method ?? 'GET';
        sent.push({ method, path, body: init.body ? JSON.parse(init.body) as Record<string, unknown> : null });
        return method === 'POST' ? onPress() : method === 'DELETE' ? { ok: true, data: { closed: true } } : { ok: true, data: state };
    }) as never);
});
afterEach(() => jest.useRealTimers());

describe('a new person', () => {
    test('is told which salon this is, signs in, and comes back to «Продолжить на планшете»; the tablet does not wait', async () => {
        mockUser = null;
        const view = await show(ready({ person: null }));
        expect(sent).toEqual([{ method: 'GET', path: `${ROUTE}?code=${CODE}`, body: null }]);
        expect(screen.getByText('Салон · Центр')).toBeTruthy();
        expect(title()).toBe('Встать в очередь');
        expect(screen.getByText(/Планшет вас не ждёт/)).toBeTruthy();
        await pass(60_000);
        expect(asked()).toBe(1);
        await press('desk-phone-sign-in');
        expect(mockNavigation.navigate).toHaveBeenCalledWith('Auth', { screen: 'SignIn' });

        // The sign-in closes itself: the screen under it starts afresh for this person.
        mockUser = 'user-2';
        state = ready();
        view.rerender(node());
        await pass(0);
        expect(title()).toBe('Здравствуйте, Айгуль!');
        expect(screen.getByTestId('desk-phone-continue')).toBeTruthy();
    });

    test('where nobody can join, is offered another time, and the team still finds the way in', async () => {
        mockUser = null;
        await show(ready({ person: null, queue: false }));
        expect(title()).toBe('Сейчас встать в очередь нельзя');
        expect(screen.getByTestId('desk-phone-sign-in')).toBeTruthy();
        await press('desk-phone-book');
        expect(mockNavigation.navigate).toHaveBeenCalledWith('Booking', { slug: 'salon', previewName: 'Салон' });
    });

    test('came back too late: scans again, but does not sign in again', async () => {
        await show({ status: 'old' });
        expect(screen.getByText('Вы уже вошли, второй раз это не нужно.')).toBeTruthy();
        expect(screen.queryByTestId('desk-phone-sign-in')).toBeNull();
    });
});

describe('«Продолжить на планшете»', () => {
    test('opens the tablet with one press, watches it, and goes to «Моя очередь»', async () => {
        await show(ready());
        await press('desk-phone-continue');
        expect(sent[1]).toEqual({ method: 'POST', path: ROUTE, body: { code: CODE, as: 'client' } });
        expect(screen.getByTestId('desk-phone-screen-opening')).toBeTruthy();
        state = ready({ person: person({ opened: { as: 'client', shown: true } }) });
        await pass(3_000);
        expect(screen.getByTestId('desk-phone-screen-open')).toBeTruthy();
        expect(mockNavigation.replace).not.toHaveBeenCalled();
        state = ready({ person: person({ queued: QUEUED }) });
        await pass(6_000);
        expect(mockNavigation.replace).toHaveBeenCalledWith('MyQueue', { entryId: 'e1' });
    });

    test('asks a name and a number of whoever has none, and sends nothing without them', async () => {
        await show(ready({ person: person({ name: null, phone: false }) }));
        await press('desk-phone-continue');
        expect(screen.getByText('Введите ваше имя')).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('desk-phone-name'), ' Айгуль ');
        await press('desk-phone-continue');
        expect(sent.filter(({ method }) => method === 'POST')).toEqual([]);
        fireEvent.changeText(screen.getByTestId('desk-phone-number'), '555123456');
        await press('desk-phone-continue');
        expect(sent[sent.length - 1]).toEqual({ method: 'POST', path: ROUTE, body: { code: CODE, as: 'client', name: 'Айгуль', phone: '+996555123456' } });
    });

    test('a name the server refuses is said at the field', async () => {
        await show(ready({ person: person({ name: null }) }));
        onPress = refused(400, 'client_name_required', 'Напишите, как вас зовут');
        fireEvent.changeText(screen.getByTestId('desk-phone-name'), '123');
        await press('desk-phone-continue');
        expect(screen.getByText('Напишите, как вас зовут')).toBeTruthy();
        expect(screen.queryByTestId('desk-phone-notice')).toBeNull();
    });

    test('waits while somebody else is at the tablet, and comes to life by itself', async () => {
        await show(ready({ busy: true }));
        expect(disabled('desk-phone-continue')).toBe(true);
        expect(screen.getByText(/Планшет занят/)).toBeTruthy();
        state = ready();
        await pass(5_000);
        expect(disabled('desk-phone-continue')).toBeFalsy();
        expect(screen.queryByTestId('desk-phone-wait')).toBeNull();
    });

    test('a tablet somebody else took a moment earlier is said once, by the screen itself', async () => {
        await show(ready());
        onPress = refused(409, 'desk_taken');
        state = ready({ busy: true });
        await press('desk-phone-continue');
        expect(screen.queryByTestId('desk-phone-notice')).toBeNull();
        expect(screen.getByText(/Планшет занят/)).toBeTruthy();
    });

    test('any other refusal is said in the words of the server; without a network, that there is none', async () => {
        await show(ready());
        onPress = refused(403, 'forbidden', 'С этого аккаунта сейчас нельзя встать в очередь');
        await press('desk-phone-continue');
        expect(screen.getByText('С этого аккаунта сейчас нельзя встать в очередь')).toBeTruthy();
        onPress = () => Promise.reject(new ApiError('Network request failed'));
        await press('desk-phone-continue');
        expect(screen.getByText('Нет связи. Проверьте интернет.')).toBeTruthy();
        expect(sent.filter(({ method }) => method === 'POST')).toHaveLength(2);
    });

    test('is quiet under another screen or with the app closed, and asks at once on the way back', async () => {
        await show(ready({ busy: true }));
        mockFocused = false;
        await tell('blur');
        await pass(120_000);
        expect(asked()).toBe(1);
        mockFocused = true;
        await tell('focus');
        expect(asked()).toBe(2);
    });

    test('another QR starts the screen afresh', async () => {
        const view = await show(ready());
        mockCode = 'ZZZZZZZZZZ';
        state = { status: 'old' };
        view.rerender(node());
        await pass(0);
        expect(sent[sent.length - 1].path).toBe(`${ROUTE}?code=ZZZZZZZZZZ`);
        expect(screen.getByTestId('desk-phone-screen-old')).toBeTruthy();
    });
});

describe('nothing to do at the tablet', () => {
    test('for whoever is booked today: the time is said, and the queue is only a second choice', async () => {
        await show(ready({ person: person({ booking: { start_at: '2026-12-25T09:00:00Z', staff_name: 'Эльмира' } }) }));
        expect(title()).toBe('Сегодня в 15:00 у вас запись к мастеру Эльмира');
        await press('desk-phone-anyway');
        expect(screen.getByTestId('desk-phone-continue')).toBeTruthy();
    });

    test('for whoever is in the queue already: the place, and nobody is sent away from here', async () => {
        await show(ready({ person: person({ queued: QUEUED }) }));
        expect(title()).toBe('Вы в очереди к мастеру Азиз');
        expect(mockNavigation.replace).not.toHaveBeenCalled();
        await press('desk-phone-place');
        expect(mockNavigation.navigate).toHaveBeenCalledWith('MyQueue', { entryId: 'e1' });
    });
});

describe('the team', () => {
    const team = (over: Partial<PhonePerson> = {}) => person({ team: true, numbers: [12, 47, 80], ...over });

    test('chooses the number that stands on the tablet, and closes the work screen from the phone', async () => {
        await show(ready({ person: team() }));
        expect(screen.getByText(/Планшет «У входа»/)).toBeTruthy();
        onPress = async () => ({ ok: true, data: { opened: 'work' } });
        await press('desk-phone-number-47');
        expect(sent[1].body).toEqual({ code: CODE, as: 'work', number: 47 });
        expect(screen.getByTestId('desk-phone-screen-workOpening')).toBeTruthy();
        state = ready({ person: team({ opened: { as: 'work', shown: true }, queued: QUEUED }) });
        await pass(3_000);
        expect(screen.getByTestId('desk-phone-screen-workOpen')).toBeTruthy();
        // A place of their own in the queue does not take them away from it.
        expect(mockNavigation.replace).not.toHaveBeenCalled();
        state = ready({ person: team() });
        await press('desk-phone-close');
        expect(sent.map(({ method }) => method).slice(-2)).toEqual(['DELETE', 'GET']);
        expect(screen.getByTestId('desk-phone-screen-work')).toBeTruthy();
    });

    test('another number opens nothing, and this QR is over for the team', async () => {
        await show(ready({ person: team() }));
        onPress = refused(403, 'desk_number', 'Это другое число.');
        state = ready({ person: team({ numbers: null }) });
        await press('desk-phone-number-12');
        expect(screen.getByText('Это другое число.')).toBeTruthy();
        expect(screen.queryByTestId('desk-phone-number-12')).toBeNull();
        expect(screen.queryByTestId('desk-phone-work-old')).toBeNull();
    });

    test('can join the queue like anybody else, and come back to the work screen', async () => {
        await show(ready({ person: team() }));
        await press('desk-phone-queue');
        expect(screen.getByTestId('desk-phone-continue')).toBeTruthy();
        await press('desk-phone-work-back');
        expect(screen.getByTestId('desk-phone-number-47')).toBeTruthy();
    });
});

test('with the app in the background nothing is asked', async () => {
    const heard: ((next: string) => void)[] = [];
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (next: string) => void) => {
        heard.push(listener);
        return { remove: jest.fn() };
    }) as never);
    const before = AppState.currentState;
    await show(ready({ busy: true }));
    AppState.currentState = 'background';
    await act(async () => heard.forEach((listener) => listener('background')));
    await pass(120_000);
    expect(asked()).toBe(1);
    AppState.currentState = 'active';
    await act(async () => heard.forEach((listener) => listener('active')));
    await pass(0);
    expect(asked()).toBe(2);
    AppState.currentState = before;
    spy.mockRestore();
});
