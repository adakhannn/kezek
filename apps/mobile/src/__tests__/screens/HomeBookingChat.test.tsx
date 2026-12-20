import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import { HomeBookingChat } from '../../screens/home/HomeBookingChat';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../components/assistant/VoiceButton', () => ({ VoiceButton: () => null }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const onOpenPlace = jest.fn();
const PLACE = { slug: 'barber', name: 'Барбер', address: 'Ош' };

const show = () => render(
    <QueryClientProvider client={createTestQueryClient()}><HomeBookingChat onOpenPlace={onOpenPlace} /></QueryClientProvider>,
);
beforeEach(() => { api.mockReset(); onOpenPlace.mockReset(); });

test('shows nothing when no business books by chat or the check fails', async () => {
    api.mockResolvedValueOnce({ ok: true, enabled: false });
    const { unmount } = show();
    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/public/assistant'));
    expect(screen.queryByTestId('home-chat')).toBeNull();
    unmount();
    api.mockRejectedValueOnce(new Error('offline'));
    show();
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('home-chat')).toBeNull();
});

test('finds places by the person\'s words and opens the chosen one with them', async () => {
    api.mockResolvedValueOnce({ ok: true, enabled: true });
    show();
    const input = await screen.findByTestId('home-chat-input');
    api.mockResolvedValueOnce({ ok: true, businesses: [PLACE] });
    fireEvent.changeText(input, ' стрижка завтра ');
    fireEvent.press(screen.getByTestId('home-chat-send'));
    fireEvent.press(await screen.findByTestId('home-chat-place-barber'));
    expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({ text: 'стрижка завтра' });
    expect(onOpenPlace).toHaveBeenCalledWith(PLACE, 'стрижка завтра');
    api.mockResolvedValueOnce({ ok: true, businesses: [] });
    fireEvent.press(screen.getByTestId('home-chat-send'));
    expect(await screen.findByText(/Подходящего места с записью в чате нет/)).toBeTruthy();
});

test('«the same place as last time»: says whether it was found', async () => {
    api.mockResolvedValueOnce({ ok: true, enabled: true });
    show();
    fireEvent.changeText(await screen.findByTestId('home-chat-input'), 'как в прошлый раз');
    for (const [previous, text] of [['found', 'Вы там уже были:'], ['sign_in', /Войдите, и мы найдём/]] as const) {
        api.mockResolvedValueOnce({ ok: true, businesses: [PLACE], previous });
        fireEvent.press(screen.getByTestId('home-chat-send'));
        expect(await screen.findByText(text)).toBeTruthy();
    }
});
