/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { HomeBookingChat } from '@/app/_components/home/HomeBookingChat';
import { peekHomeChatHandoff } from '@/lib/assistant/homeChatHandoff';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    return { useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key }) };
});
const json = (status: number, value: unknown) => ({ ok: status < 400, status, json: async () => value }) as unknown as Response;
const fetchMock = jest.fn();
beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    window.sessionStorage.clear();
});

async function ask(text: string) {
    fireEvent.change(await screen.findByTestId('home-chat-input'), { target: { value: text } });
    fireEvent.click(screen.getByTestId('home-chat-send'));
}

test('renders nothing when no business books by chat or the check fails', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: false }));
    const { container, unmount } = render(<HomeBookingChat />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.innerHTML).toBe('');
    unmount();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const second = render(<HomeBookingChat />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(second.container.innerHTML).toBe('');
});

test('shows the places and carries the words to the chosen one, not in its address', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true }));
    render(<HomeBookingChat />);
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, businesses: [{ slug: 'barber', name: 'Барбер', address: 'Ош' }] }));
    await ask(' стрижка завтра ');
    const place = await screen.findByTestId('home-chat-place');
    expect(place.getAttribute('href')).toBe('/b/barber');
    fireEvent.click(place);
    expect(peekHomeChatHandoff('barber')).toBe('стрижка завтра');
    expect(peekHomeChatHandoff('other')).toBeNull();
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 31 * 60_000);
    expect(peekHomeChatHandoff('barber')).toBeNull();
    jest.restoreAllMocks();
});

test('says when nothing fits and shows the reason of a refusal', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true }));
    render(<HomeBookingChat />);
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, businesses: [] }));
    await ask('космос');
    expect((await screen.findByText(/Подходящего места с записью в чате нет/))).toBeTruthy();
    fetchMock.mockResolvedValueOnce(json(429, { ok: false, message: 'Подождите' }));
    await ask('стрижка');
    expect(await screen.findByText('Подождите')).toBeTruthy();
});

test('«the same place as last time»: says whether it was found', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { ok: true, enabled: true }));
    render(<HomeBookingChat />);
    const businesses = [{ slug: 'barber', name: 'Барбер', address: 'Ош' }];
    for (const [previous, text] of [['found', 'Вы там уже были:'], ['sign_in', /Войдите, и мы найдём/], ['none', /Прошлых записей/]] as const) {
        fetchMock.mockResolvedValueOnce(json(200, { ok: true, businesses, previous }));
        await ask('как в прошлый раз');
        expect(await screen.findByText(text)).toBeTruthy();
    }
});
