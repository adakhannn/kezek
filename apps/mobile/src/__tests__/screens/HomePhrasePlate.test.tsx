/**
 * «Подобрать место по этой фразе?» on the home screen (docs/assistant/ASSISTANT.md §v6): the words nobody in the catalogue answers go to the
 * booking chat, and the chosen place's chat goes on from the same words.
 */
import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import { NobodyPlate } from '../../screens/home/BoardMessages';
import { PhrasePlate } from '../../screens/home/PhrasePlate';
import { serve } from '../homeAnswers';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

const api = jest.mocked(apiRequest);
const onOpenPlace = jest.fn();
const onShowAll = jest.fn();
const STATUS = '/api/public/assistant';
const FIND = '/api/public/assistant/find';
const PLACE = { slug: 'barber', name: 'Барбер', address: 'Кыргызстан, Ош, улица Ленина, 1; Кыргызстан, Ош, улица Курманжан Датка, 7' };

const show = (q = 'стрижка завтра') => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <PhrasePlate q={q} onShowAll={onShowAll} onOpenPlace={onOpenPlace} otherwise={<Text>Обычное сообщение</Text>} />
    </QueryClientProvider>,
);

beforeEach(() => {
    api.mockReset();
    onOpenPlace.mockReset();
    onShowAll.mockReset();
});

test.each([['is off', { ok: true, enabled: false }], ['cannot be asked', new Error('offline')]])('while the chat %s the ordinary message stands', async (_state, status) => {
    serve(api, { [STATUS]: status });
    show();
    await waitFor(() => expect(api).toHaveBeenCalledWith(STATUS));
    expect(screen.getByText('Обычное сообщение')).toBeTruthy();
    expect(screen.queryByTestId('home-phrase')).toBeNull();
});

test('finds places by the person\'s words and opens the chosen one with them', async () => {
    serve(api, { [STATUS]: { ok: true, enabled: true }, [FIND]: { ok: true, businesses: [PLACE] } });
    show();
    expect(await screen.findByText('«стрижка завтра». Подбирает ИИ. Запись появится, только когда вы её подтвердите.')).toBeTruthy();
    expect(screen.queryByText('Обычное сообщение')).toBeNull();

    fireEvent.press(screen.getByTestId('home-phrase-find'));
    const found = await screen.findByTestId('home-phrase-place-barber');
    expect(found).toHaveTextContent('Барберулица Ленина, 1; улица Курманжан Датка, 7');
    expect(found.props.accessibilityLabel).toBe('Записаться в чате: Барбер');
    expect(screen.getByText('Подходит вам:')).toBeTruthy();
    // The question is answered: its buttons are gone.
    expect(screen.queryByTestId('home-phrase-find')).toBeNull();
    const [, request] = api.mock.calls.find(([endpoint]) => endpoint === FIND)!;
    expect(JSON.parse(String(request?.body))).toEqual({ text: 'стрижка завтра' });

    fireEvent.press(found);
    expect(onOpenPlace).toHaveBeenCalledWith(PLACE, 'стрижка завтра');
});

test.each([
    ['found', 'Вы там уже были:'],
    ['sign_in', 'Войдите, и мы найдём места, где вы уже были. Пока подходят эти:'],
    ['none', 'Прошлых записей в этих местах мы не нашли. Подходят:'],
])('«the same place as last time», %s', async (previous, text) => {
    serve(api, { [STATUS]: { ok: true, enabled: true }, [FIND]: { ok: true, businesses: [PLACE], previous } });
    show('как в прошлый раз');
    fireEvent.press(await screen.findByTestId('home-phrase-find'));
    expect(await screen.findByText(text)).toBeTruthy();
});

test('nothing found, or the answer did not come: it says so, and both ways stay', async () => {
    serve(api, { [STATUS]: { ok: true, enabled: true }, [FIND]: { ok: true, businesses: [] } });
    show();
    fireEvent.press(await screen.findByTestId('home-phrase-find'));
    expect(await screen.findByText(/ИИ не нашёл подходящего места/)).toBeTruthy();

    serve(api, { [FIND]: new Error('boom') });
    fireEvent.press(screen.getByTestId('home-phrase-find'));
    expect(await screen.findByText(/Не получилось подобрать место/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('home-show-all'));
    expect(onShowAll).toHaveBeenCalled();
});

test('one word is a search, not a phrase: the chat is not even asked', async () => {
    serve(api, { [STATUS]: { ok: true, enabled: true } });
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <NobodyPlate filters={{ q: 'пилатес', kind: null, audience: null }} kinds={[]} onShowAll={onShowAll} onEverywhere={jest.fn()} onOpenPlace={onOpenPlace} />
        </QueryClientProvider>,
    );
    expect(screen.getByTestId('home-nobody')).toBeTruthy();
    await waitFor(() => expect(api).not.toHaveBeenCalled());
});
