/**
 * Home «Живые таблички» (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1): the front with its search and filters, what stands in place of the
 * plates, the pages of the list and the signs after it. The plates with their times and the day sign: HomeTimes.test.tsx; the client's own
 * visit: HomeVisit.test.tsx.
 */
import React from 'react';
import { Linking, Share } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';

import { AudienceProvider } from '../../contexts/AudienceContext';
import { apiRequest } from '../../lib/api';
import { NavigationSessionProvider } from '../../navigation/NavigationSessionContext';
import HomeScreen from '../../screens/HomeScreen';
import { NAILS, NEVER, TODAY, free, homePage, place, serve, times } from '../homeAnswers';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();
let mockIsOffline = false;
let mockUser: { id: string } | null = null;

jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }) }));
jest.mock('../../hooks/useNetworkStatus', () => ({ useNetworkStatus: () => ({ isOffline: mockIsOffline }) }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../lib/supabase', () => ({
    supabase: {
        auth: {
            getUser: jest.fn(async () => (mockUser
                ? { data: { user: mockUser }, error: null }
                : { data: { user: null }, error: Object.assign(new Error('Auth session missing!'), { name: 'AuthSessionMissingError' }) })),
            getSession: jest.fn(async () => ({ data: { session: mockUser ? { user: mockUser } : null } })),
            onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })),
        },
    },
}));

const api = jest.mocked(apiRequest);
const PLACES = [place('biz-a', 'Альфа'), place('biz-b', 'Браво')];
const LIST = '/mobile/home';
const TIMES = '/public/availability';
const ANSWERS = { [LIST]: homePage(PLACES), [TIMES]: times(TODAY, [free('biz-a', TODAY, '14:00'), free('biz-b', TODAY, '15:00')]) };

function screenOf() {
    const client = createTestQueryClient();
    const session = mockUser ? { user: mockUser } as Session : null;
    return (
        <QueryClientProvider client={client}>
            <NavigationSessionProvider value={{ session, hasSession: Boolean(session) }}>
                <AudienceProvider><HomeScreen /></AudienceProvider>
            </NavigationSessionProvider>
        </QueryClientProvider>
    );
}

/** The lists asked for, without the address: «cat=…&page=1». */
const lists = () => api.mock.calls.map(([endpoint]) => endpoint).filter((endpoint) => endpoint.startsWith(LIST)).map((endpoint) => decodeURIComponent(endpoint.split('?')[1]));
const shownNames = () => (screen.getByTestId('home-list').props.data as { row: { salon: { name: string } } }[]).map(({ row }) => row.salon.name);

beforeEach(() => {
    mockIsOffline = false;
    mockUser = null;
    mockNavigate.mockReset();
    api.mockReset();
    serve(api, ANSWERS);
});
afterEach(() => { jest.restoreAllMocks(); });

test('signed out: the promise, the plates, the call for one\'s own master, the invitation and how a booking goes', async () => {
    render(screenOf());

    expect(await screen.findByTestId('home-salon-biz-a')).toBeTruthy();
    expect(screen.getByTestId('home-title')).toHaveTextContent('Выберите время и приходите');
    expect(screen.getByText('Запись к мастерам и в заведения Оша.\nБез звонков и переписки.')).toBeTruthy();
    expect(shownNames()).toEqual(['Альфа', 'Браво']);
    expect(screen.getByTestId('home-call')).toBeTruthy();
    expect(screen.getByTestId('home-invite')).toHaveTextContent(/период запуска бесплатно/);
    expect(screen.getByText('Войдите или создайте аккаунт')).toBeTruthy();
    // Nobody lets clients into a live queue yet, and all the places are on the screen.
    expect(screen.queryByTestId('home-live-queue')).toBeNull();
    expect(screen.queryByTestId('home-more')).toBeNull();
    // One answer for everybody: the CDN keeps it.
    expect(api).toHaveBeenCalledWith('/mobile/home?page=1', { skipAuth: true });

    fireEvent.press(screen.getByTestId('home-map'));
    expect(mockNavigate).toHaveBeenCalledWith('Map');
});

test('while the list is on its way: the shapes of plates, and nothing is promised', async () => {
    serve(api, { ...ANSWERS, [LIST]: () => NEVER });
    render(screenOf());

    expect(screen.getByTestId('home-loading')).toHaveProp('accessibilityLabel', 'Загружаем заведения');
    expect(screen.getAllByTestId('home-plate-skeleton')).toHaveLength(6);
    await waitFor(() => expect(lists()).toEqual(['page=1']));
    expect(screen.queryByTestId('home-kind-barbershop')).toBeNull();
    expect(screen.getByTestId('home-audience')).toHaveTextContent('Кому: всем');
    expect(screen.queryByTestId('home-invite')).toBeNull();
    expect(screen.queryByTestId('home-nobody')).toBeNull();
});

test('the list was not read: it says so, and «Повторить» asks again', async () => {
    serve(api, { ...ANSWERS, [LIST]: new Error('HTTP 500') });
    render(screenOf());

    expect(await screen.findByText('Не удалось загрузить список')).toBeTruthy();
    expect(screen.queryByTestId('home-nobody')).toBeNull();
    // What was not read is not promised.
    expect(screen.getByTestId('home-invite')).not.toHaveTextContent(/бесплатно/);
    serve(api, ANSWERS);
    fireEvent.press(screen.getByTestId('home-retry'));
    expect(await screen.findByTestId('home-salon-biz-a')).toBeTruthy();
    expect(screen.queryByTestId('home-failed')).toBeNull();
});

test('without a connection: the banner and the same message; the list comes back with the connection', async () => {
    mockIsOffline = true;
    onlineManager.setOnline(false);
    api.mockRejectedValue(new TypeError('Network request failed'));
    try {
        render(screenOf());
        expect(await screen.findByTestId('home-failed')).toBeTruthy();
        expect(within(screen.getByTestId('home-front')).getByText(/Нет сети|Нет интернета|Нет подключения/)).toBeTruthy();
        expect(lists()).toHaveLength(1);

        mockIsOffline = false;
        serve(api, ANSWERS);
        act(() => onlineManager.setOnline(true));
        expect(await screen.findByTestId('home-salon-biz-a')).toBeTruthy();
    } finally {
        onlineManager.setOnline(true);
    }
});

test('a kind of service: its button asks for it, a second press takes it off', async () => {
    serve(api, { ...ANSWERS, [LIST]: (endpoint: string) => (endpoint.includes('cat=') ? homePage([PLACES[1]]) : homePage(PLACES)) });
    render(screenOf());
    await screen.findByTestId('home-salon-biz-a');

    const nails = screen.getByTestId('home-kind-manikyur-pedikyur');
    expect(nails).toHaveTextContent('Маникюр и педикюр');
    expect(nails.props.accessibilityState).toEqual({ selected: false });
    fireEvent.press(nails);
    await waitFor(() => expect(shownNames()).toEqual(['Браво']));
    expect(lists()).toEqual(['page=1', 'cat=manikyur-pedikyur&page=1']);
    expect(screen.getByTestId('home-kind-manikyur-pedikyur').props.accessibilityState).toEqual({ selected: true });

    fireEvent.press(screen.getByTestId('home-kind-manikyur-pedikyur'));
    await waitFor(() => expect(shownNames()).toEqual(['Альфа', 'Браво']));
});

test('one kind alone is no choice: its button is not offered', async () => {
    serve(api, { ...ANSWERS, [LIST]: homePage(PLACES, { kinds: [NAILS] }) });
    render(screenOf());
    await screen.findByTestId('home-salon-biz-a');
    expect(screen.queryByTestId('home-kind-manikyur-pedikyur')).toBeNull();
    expect(screen.getByTestId('home-audience')).toBeTruthy();
});

test('a kind that cannot be read can still be taken off', async () => {
    serve(api, { ...ANSWERS, [LIST]: (endpoint: string) => (endpoint.includes('cat=') ? new Error('HTTP 500') : homePage(PLACES)) });
    render(screenOf());
    fireEvent.press(await screen.findByTestId('home-kind-barbershop'));
    expect(await screen.findByTestId('home-failed')).toBeTruthy();
    fireEvent.press(screen.getByTestId('home-kind-barbershop'));
    expect(await screen.findByTestId('home-salon-biz-a')).toBeTruthy();
});

test('«Кому: всем» opens the three sides; the chosen one is named and asked for, nobody is asked first', async () => {
    render(screenOf());
    await screen.findByTestId('home-salon-biz-a');
    expect(screen.queryByTestId('home-audience-sheet')).toBeNull();

    fireEvent.press(screen.getByTestId('home-audience'));
    expect(await screen.findByText('Кому подбираем услуги?')).toBeTruthy();
    expect(screen.getByTestId('home-audience-all').props.accessibilityState).toMatchObject({ checked: true });
    fireEvent.press(screen.getByTestId('home-audience-men'));

    expect(await screen.findByText('Кому: мужчинам')).toBeTruthy();
    await waitFor(() => expect(lists()).toContain('audience=men&page=1'));
    await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringMatching(/^\/public\/availability\?.*&audience=men$/), { skipAuth: true }));
});

describe('the search', () => {
    test('answers after a pause in typing, not at every letter', async () => {
        render(screenOf());
        const field = await screen.findByTestId('home-search');
        fireEvent.changeText(field, 'С');
        fireEvent.changeText(field, 'Ст');
        fireEvent.changeText(field, 'Стрижка ');
        await waitFor(() => expect(lists()).toContain('q=Стрижка&page=1'));
        expect(lists()).toEqual(['page=1', 'q=Стрижка&page=1']);
        expect(field.props.value).toBe('Стрижка ');
    });

    test('one letter waits for the next one, or for «Найти» on the keyboard', async () => {
        render(screenOf());
        const field = await screen.findByTestId('home-search');
        fireEvent.changeText(field, 'С');
        await act(() => new Promise((resolve) => { setTimeout(resolve, 500); }));
        expect(lists()).toEqual(['page=1']);
        fireEvent(field, 'submitEditing');
        await waitFor(() => expect(lists()).toContain('q=С&page=1'));
    });

    test('nobody: it repeats the words, and «Показать все» empties the field too', async () => {
        serve(api, { ...ANSWERS, [LIST]: (endpoint: string) => homePage(endpoint.includes('q=') ? [] : PLACES) });
        render(screenOf());
        fireEvent.changeText(await screen.findByTestId('home-search'), 'пилатес');
        expect(await screen.findByText('По запросу «пилатес» никого нет')).toBeTruthy();
        expect(screen.getByText('Попробуйте другое слово: услугу, название или улицу.')).toBeTruthy();
        expect(screen.queryByTestId('home-everywhere')).toBeNull();

        fireEvent.press(screen.getByTestId('home-show-all'));
        expect(await screen.findByTestId('home-salon-biz-a')).toBeTruthy();
        expect(screen.getByTestId('home-search').props.value).toBe('');
    });

    test('nobody of the chosen kind: it names the filter, and «Искать среди всех» keeps the words', async () => {
        serve(api, { ...ANSWERS, [LIST]: (endpoint: string) => homePage(endpoint.includes('q=') && endpoint.includes('cat=') ? [] : PLACES) });
        render(screenOf());
        fireEvent.press(await screen.findByTestId('home-kind-barbershop'));
        fireEvent.changeText(screen.getByTestId('home-search'), 'укладка');
        expect(await screen.findByText('Сейчас выбрано: Барбершоп.')).toBeTruthy();

        fireEvent.press(screen.getByTestId('home-everywhere'));
        expect(await screen.findByTestId('home-salon-biz-a')).toBeTruthy();
        expect(lists().at(-1)).toBe('q=укладка&page=1');
        expect(screen.getByTestId('home-search').props.value).toBe('укладка');
        expect(screen.getByTestId('home-kind-barbershop').props.accessibilityState).toEqual({ selected: false });
    });

    test('the cross empties the field at once', async () => {
        render(screenOf());
        const field = await screen.findByTestId('home-search');
        expect(screen.queryByTestId('home-search-clear')).toBeNull();
        fireEvent.changeText(field, 'маникюр');
        fireEvent.press(screen.getByLabelText('Очистить поиск'));
        expect(field.props.value).toBe('');
        expect(screen.queryByTestId('home-search-clear')).toBeNull();
    });

    test('a phrase nobody answers goes to the booking chat; its place opens with the same words', async () => {
        serve(api, {
            ...ANSWERS,
            [LIST]: (endpoint: string) => homePage(endpoint.includes('q=') ? [] : PLACES),
            '/api/public/assistant': { enabled: true },
            '/api/public/assistant/voice': { enabled: false },
            '/api/public/assistant/find': { businesses: [{ slug: 'biz-b-page', name: 'Браво', address: 'Ош, улица Ленина, 1' }] },
        });
        render(screenOf());
        fireEvent.changeText(await screen.findByTestId('home-search'), 'стрижка завтра вечером');
        fireEvent.press(await screen.findByTestId('home-phrase-find'));
        fireEvent.press(await screen.findByTestId('home-phrase-place-biz-b-page'));
        expect(mockNavigate).toHaveBeenCalledWith('Business', { slug: 'biz-b-page', previewName: 'Браво', ask: 'стрижка завтра вечером' });
    });
});

describe('a long list', () => {
    const many = Array.from({ length: 21 }, (_, index) => place(`biz-${index + 1}`, `Место ${index + 1}`));
    const byPages = (endpoint: string) => homePage(endpoint.endsWith('page=2') ? many.slice(20) : many.slice(0, 20), { total: 21 });

    test('seven plates at first; «Показать ещё» adds seven and asks for the next page in time', async () => {
        serve(api, { [LIST]: byPages, [TIMES]: times(TODAY, []) });
        render(screenOf());
        expect(await screen.findByTestId('home-more')).toHaveTextContent(/Показать ещё.*7 из 21/);
        expect(shownNames()).toHaveLength(7);

        fireEvent.press(screen.getByTestId('home-more'));
        expect(shownNames()).toHaveLength(14);
        expect(lists()).toEqual(['page=1']);

        fireEvent.press(screen.getByTestId('home-more'));
        await waitFor(() => expect(shownNames()).toHaveLength(21));
        expect(lists()).toEqual(['page=1', 'page=2']);
        expect(shownNames().at(-1)).toBe('Место 21');
        expect(screen.queryByTestId('home-more')).toBeNull();
    });

    test('the next page was not read: the plates stay, and the button asks again', async () => {
        serve(api, { [LIST]: (endpoint: string) => (endpoint.endsWith('page=2') ? new Error('HTTP 500') : byPages(endpoint)), [TIMES]: times(TODAY, []) });
        render(screenOf());
        fireEvent.press(await screen.findByTestId('home-more'));
        fireEvent.press(screen.getByTestId('home-more'));
        expect(await screen.findByTestId('home-more-failed')).toBeTruthy();
        expect(shownNames()).toHaveLength(20);

        serve(api, { [LIST]: byPages, [TIMES]: times(TODAY, []) });
        fireEvent.press(screen.getByTestId('home-more'));
        await waitFor(() => expect(shownNames()).toHaveLength(21));
        expect(screen.queryByTestId('home-more-failed')).toBeNull();
    });
});

test('a pull down asks again for the list and for the free times', async () => {
    render(screenOf());
    await screen.findByText('с 14:00');
    api.mockClear();
    await act(async () => { await screen.getByTestId('home-list').props.refreshControl.props.onRefresh(); });
    expect(api.mock.calls.map(([endpoint]) => endpoint.split('?')[0]).sort()).toEqual([LIST, TIMES]);
});

describe('the signs after the plates', () => {
    test('«Позовите его» sends the page for businesses by the phone\'s own sheet', async () => {
        const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
        render(screenOf());
        fireEvent.press(await screen.findByTestId('home-call'));
        expect(share).toHaveBeenCalledWith({ message: expect.stringMatching(/^В Kelchi клиенты записываются сами.* https?:\/\/\S+\/business\S*$/) });

        share.mockRejectedValue(new Error('no sheet'));
        fireEvent.press(screen.getByTestId('home-call'));
        expect(await screen.findByText('Не получилось')).toBeTruthy();
    });

    test('«Подключить бизнес» opens the application, «Подробнее» the page of the website', async () => {
        const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        render(screenOf());
        fireEvent.press(await screen.findByTestId('home-invite-connect'));
        expect(mockNavigate).toHaveBeenCalledWith('BusinessApply');
        fireEvent.press(screen.getByTestId('home-invite-more'));
        expect(open).toHaveBeenCalledWith(expect.stringMatching(/\/business/));
    });

    test.each([
        ['a client', { isBusinessManager: false, isStaff: false }, true],
        ['an owner', { isBusinessManager: true, isStaff: false }, false],
        ['a master', { isBusinessManager: false, isStaff: true }, false],
    ])('the invitation for %s', async (_who, roles, invited) => {
        mockUser = { id: 'user-1' };
        serve(api, { ...ANSWERS, '/me/roles': { data: roles }, '/mobile/bookings': [], '/api/queue/my': { ok: true, data: { items: [] } } });
        render(screenOf());
        await screen.findByTestId('home-salon-biz-a');
        await waitFor(() => expect(api).toHaveBeenCalledWith('/me/roles'));
        // The answer has been read: until then nobody is invited.
        await act(() => new Promise((resolve) => { setTimeout(resolve, 50); }));
        expect(Boolean(screen.queryByTestId('home-invite'))).toBe(invited);
        expect(screen.getByTestId('home-call')).toBeTruthy();
    });

    test('«Можно и без записи» only while clients may join some queue', async () => {
        serve(api, { ...ANSWERS, [LIST]: homePage(PLACES, { facts: { queueExists: true, free: false } }) });
        render(screenOf());
        await screen.findByTestId('home-salon-biz-a');
        expect(screen.getByTestId('home-live-queue')).toHaveTextContent(/Пример: так это выглядит в телефоне/);
        expect(screen.getByTestId('home-invite')).not.toHaveTextContent(/бесплатно/);
    });
});
