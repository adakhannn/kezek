/**
 * «Записаться в чате» on the salon screen (docs/assistant/ASSISTANT.md §v3), the website's ClientBookingChat: hidden
 * unless the status GET says enabled (and on any failure), a guest sign-in prompt, the bottom sheet with chips, the
 * streamed answer, the draft card «Записаться» → «Вы записаны» → the booking, «Изменить», the error, unavailable and
 * month-limit lines, and the history kept per viewer and slug.
 */
import React from 'react';
import { Linking } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';

import { ApiError } from '@shared-client/api';

import { apiRequest } from '../../../lib/api';
import { chatHistoryGeneration, clearChatHistories, clientChatHistoryKey, readChatHistory, writeChatHistory } from '../../../lib/assistant/chatHistory';
import type { AssistantSseEvent, DraftSummary } from '../../../lib/assistant/sse';
import { postSse, type SseRequest, type SseResult } from '../../../lib/assistant/streamSse';
import { NavigationSessionProvider } from '../../../navigation/NavigationSessionContext';
import ClientBookingChat from '../../../screens/business/chat/ClientBookingChat';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../lib/assistant/streamSse', () => ({ postSse: jest.fn() }));

const mockNavigate = jest.fn();
const mockSetParams = jest.fn();
const mockNavigation = { navigate: mockNavigate, goBack: jest.fn(), setParams: mockSetParams };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => ({ params: {} }),
}));

jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const sse = postSse as jest.MockedFunction<typeof postSse>;
const VIEWER = 'a1b2c3d4e5f6a1b2c3d4e5f6';

const SUMMARY: DraftSummary = {
    client: { name: null, new: false },
    services: [{ name: 'Стрижка', duration_min: 60 }],
    staff_name: 'Азамат',
    branch_name: 'Центр',
    multi_branch: false,
    start_at: '2030-12-19T13:00:00Z',
    end_at: '2030-12-19T14:00:00Z',
    tz: 'Asia/Bishkek',
    price_from: 600,
    price_to: 600,
    currency: 'som',
};

let status: unknown = { ok: true, enabled: true, viewer: VIEWER };
let drafts: Record<string, unknown> = {};

function mockApi() {
    api.mockImplementation(async (endpoint: string) => {
        if (endpoint === '/api/public/salons/salon/assistant') {
            if (status instanceof Error) throw status;
            return status;
        }
        if (endpoint in drafts) {
            if (drafts[endpoint] instanceof Error) throw drafts[endpoint];
            return drafts[endpoint];
        }
        return { ok: true };
    });
}

function stream(frames: AssistantSseEvent[], result: SseResult = { kind: 'stream', finished: true }) {
    sse.mockImplementationOnce(async (request: SseRequest) => {
        frames.forEach((frame) => request.onFrame(frame));
        return result;
    });
}

const session = { user: { id: 'client-1' } } as unknown as Session;

const renderChat = (signedIn = true, ask?: string) => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <NavigationSessionProvider value={{ session: signedIn ? session : null, hasSession: signedIn }}>
            <ClientBookingChat slug="salon" ask={ask} />
        </NavigationSessionProvider>
    </QueryClientProvider>,
);

async function openChat() {
    fireEvent.press(await screen.findByText('Открыть чат', undefined, { timeout: 5000 }));
    await screen.findByText('Здравствуйте! Подскажу цены и свободное время и подготовлю запись. Что вы хотите?');
}

beforeEach(() => {
    jest.clearAllMocks();
    sse.mockReset();
    clearChatHistories();
    status = { ok: true, enabled: true, viewer: VIEWER };
    drafts = {};
    mockApi();
});

describe('«Записаться в чате»', () => {
    test('nothing is drawn when the salon has it off or the status read fails', async () => {
        status = { ok: true, enabled: false, viewer: VIEWER };
        const first = renderChat();
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/public/salons/salon/assistant'));
        expect(screen.queryByTestId('client-chat-entry')).toBeNull();
        first.unmount();

        status = Object.assign(new Error('boom'), { status: 500 });
        renderChat();
        await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
        expect(screen.queryByTestId('client-chat-entry')).toBeNull();
    });

    test.each([
        ['no connection', () => new Error('Network request failed')],
        ['the server could not read it', () => ({ ok: true, enabled: null, viewer: null, guest_token: null, whatsapp_url: null, staff_chat: null })],
    ])('%s: nothing is forgotten, the block stays and the conversation is there', async (_name, unread) => {
        const client = createTestQueryClient();
        writeChatHistory(clientChatHistoryKey(VIEWER, 'salon'), [{ role: 'user', content: 'Вчерашний вопрос' }], chatHistoryGeneration());
        const page = () => render(
            <QueryClientProvider client={client}>
                <NavigationSessionProvider value={{ session, hasSession: true }}><ClientBookingChat slug="salon" /></NavigationSessionProvider>
            </QueryClientProvider>,
        );
        status = unread();
        const first = page();
        await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
        await act(async () => { await Promise.resolve(); });
        expect(screen.queryByTestId('client-chat-entry')).toBeNull();
        first.unmount();

        status = { ok: true, enabled: true, viewer: VIEWER };
        page();
        await screen.findByTestId('client-chat-entry', undefined, { timeout: 5000 });
        status = unread();
        await act(async () => { await client.invalidateQueries(); });
        expect(api).toHaveBeenCalledTimes(3);
        expect(screen.getByTestId('client-chat-entry')).toBeTruthy();
        await openChat();
        expect(screen.getByText('Вчерашний вопрос')).toBeTruthy();
    });

    test('the server did not recognise the signed-in client: their conversation waits for the next answer', async () => {
        writeChatHistory(clientChatHistoryKey(VIEWER, 'salon'), [{ role: 'user', content: 'Вчерашний вопрос' }], chatHistoryGeneration());
        status = { ok: true, enabled: true, viewer: null, guest_token: null };
        renderChat();
        await screen.findByTestId('client-chat-entry', undefined, { timeout: 5000 });
        expect(readChatHistory(clientChatHistoryKey(VIEWER, 'salon'))).toHaveLength(1);
    });

    test('the next answer does not name the client: the open conversation stays on the screen, and so does a talk with a person', async () => {
        const client = createTestQueryClient();
        writeChatHistory(clientChatHistoryKey(VIEWER, 'salon'), [{ role: 'user', content: 'Вчерашний вопрос' }], chatHistoryGeneration());
        status = { ok: true, enabled: true, viewer: VIEWER, staff_chat: { enabled: true, open: true } };
        render(
            <QueryClientProvider client={client}>
                <NavigationSessionProvider value={{ session, hasSession: true }}><ClientBookingChat slug="salon" /></NavigationSessionProvider>
            </QueryClientProvider>,
        );
        await openChat();
        expect(screen.getByText('Вчерашний вопрос')).toBeTruthy();
        status = { ok: true, enabled: true, viewer: null, guest_token: null, staff_chat: { enabled: true, open: false } };
        await act(async () => { await client.invalidateQueries({ queryKey: ['client-chat'] }); });
        expect(api.mock.calls.filter(([endpoint]) => endpoint === '/api/public/salons/salon/assistant')).toHaveLength(2);
        expect(screen.getByText('Вчерашний вопрос')).toBeTruthy();
        expect(screen.getByText('У вас открыт разговор с сотрудником.')).toBeTruthy();
    });

    test('«Записаться через WhatsApp» next to the chat opens WhatsApp; WhatsApp only also shows to a guest; a foreign URL is ignored', async () => {
        const url = 'https://wa.me/996555000111?text=%23k-abc234';
        const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        status = { ok: true, enabled: true, viewer: VIEWER, whatsapp_url: url };
        const both = renderChat();
        fireEvent.press(await screen.findByTestId('client-chat-whatsapp', undefined, { timeout: 5000 }));
        expect(open).toHaveBeenCalledWith(url);
        expect(screen.getByText('Открыть чат')).toBeTruthy();
        both.unmount();

        status = { ok: true, enabled: false, viewer: null, whatsapp_url: url };
        const only = renderChat(false);
        expect(await screen.findByTestId('client-chat-whatsapp', undefined, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Войдите, чтобы записаться в чате')).toBeNull();
        only.unmount();

        status = { ok: true, enabled: false, viewer: null, whatsapp_url: 'https://evil.example/?text=x' };
        renderChat(false);
        await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
        expect(screen.queryByTestId('client-chat-entry')).toBeNull();
        open.mockRestore();
    });

    test('a guest is asked to sign in', async () => {
        status = { ok: true, enabled: true, viewer: null };
        renderChat(false);
        fireEvent.press(await screen.findByText('Войдите, чтобы записаться в чате', undefined, { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('Auth', { screen: 'SignIn' });
        expect(screen.queryByText('Открыть чат')).toBeNull();
    });

    test('a chip asks; the answer streams in; «Записаться» books and «Открыть запись» opens it', async () => {
        stream([
            { event: 'tool', data: { name: 'find_free_slots' } },
            { event: 'delta', data: { text: 'Есть время в **19:00**.' } },
            { event: 'draft', data: { draft_id: 'd-1', expires_at: '2099-01-01T00:00:00Z', summary: SUMMARY } },
            { event: 'done', data: {} },
        ]);
        drafts['/api/public/salons/salon/assistant/drafts/d-1/confirm'] = { ok: true, booking_id: 'bk-1', already_confirmed: false };
        renderChat();
        await openChat();
        expect(screen.getByText('Отвечает ИИ, запись создаётся только после вашего подтверждения.')).toBeTruthy();

        fireEvent.press(screen.getByText('Свободно сегодня вечером?'));
        expect(await screen.findByText('19:00')).toBeTruthy();
        expect(sse.mock.calls[0][0]).toEqual(expect.objectContaining({
            path: '/api/public/salons/salon/assistant/chat',
            body: { messages: [{ role: 'user', content: 'Свободно сегодня вечером?' }], locale: 'ru' },
        }));
        expect(screen.getByText('Стрижка · Азамат · чт, 19 дек., 19:00–20:00 · 600 сом')).toBeTruthy();
        expect(screen.queryByText('Свободно сегодня вечером?', { exact: true })).toBeTruthy();

        fireEvent.press(screen.getByText('Записаться'));
        expect(await screen.findByText('Вы записаны')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/public/salons/salon/assistant/drafts/d-1/confirm', { method: 'POST', headers: {}, body: '{}' });
        fireEvent.press(screen.getByText('Открыть запись'));
        expect(mockNavigate).toHaveBeenCalledWith('BookingDetails', { id: 'bk-1' });
    });

    test('an account without a number: the card asks for it and books the same draft with it', async () => {
        stream([
            { event: 'draft', data: { draft_id: 'd-1', expires_at: '2099-01-01T00:00:00Z', summary: SUMMARY } },
            { event: 'done', data: {} },
        ]);
        const path = '/api/public/salons/salon/assistant/drafts/d-1/confirm';
        drafts[path] = { ok: false, error: 'client_phone_required', message: 'Укажите номер' };
        renderChat();
        await openChat();
        fireEvent.press(screen.getByText('Свободно сегодня вечером?'));
        fireEvent.press(await screen.findByText('Записаться'));
        const field = await screen.findByTestId('client-chat-draft-phone');
        const sent = api.mock.calls.length;
        fireEvent.press(screen.getByText('Записаться'));
        expect(screen.getByText('Укажите номер телефона: по нему с вами свяжутся, если что-то изменится.')).toBeTruthy();
        expect(api).toHaveBeenCalledTimes(sent);
        fireEvent.changeText(field, '555 123 456');
        drafts[path] = { ok: true, booking_id: 'bk-1', already_confirmed: false };
        fireEvent.press(screen.getByText('Записаться'));
        expect(await screen.findByText('Вы записаны')).toBeTruthy();
        expect(api).toHaveBeenLastCalledWith(path, { method: 'POST', headers: {}, body: JSON.stringify({ client_phone: '+996555123456' }) });
        expect(screen.queryByTestId('client-chat-draft-phone')).toBeNull();
    });

    test('no answer to «Записаться»: nobody says it failed; the same press books and the card names the master who got the client', async () => {
        stream([
            { event: 'draft', data: { draft_id: 'd-1', expires_at: '2099-01-01T00:00:00Z', summary: SUMMARY } },
            { event: 'done', data: {} },
        ]);
        const path = '/api/public/salons/salon/assistant/drafts/d-1/confirm';
        const noAnswer = 'Ответ от сервера не пришёл. Проверьте интернет и попробуйте ещё раз: второй записи не будет.';
        renderChat();
        await openChat();
        fireEvent.press(screen.getByText('Свободно сегодня вечером?'));
        for (const lost of [new ApiError('Network request failed'), new ApiError('HTTP 504', 504), {}]) {
            drafts[path] = lost;
            const sent = api.mock.calls.length;
            fireEvent.press(await screen.findByText('Записаться'));
            await waitFor(() => expect(api.mock.calls.length).toBeGreaterThan(sent));
            expect(await screen.findByText(noAnswer)).toBeTruthy();
            expect(screen.queryByText('Не удалось записаться. Попробуйте ещё раз.')).toBeNull();
        }
        // The server's own reason, and the general words when it gave none.
        drafts[path] = new ApiError('x', 500, { ok: false, error: 'client_assistant_failed' });
        fireEvent.press(screen.getByText('Записаться'));
        expect(await screen.findByText('Не удалось записаться. Попробуйте ещё раз.')).toBeTruthy();

        drafts[path] = { ok: true, booking_id: 'bk-1', already_confirmed: true, staff_name: 'Бермет' };
        fireEvent.press(screen.getByText('Записаться'));
        expect(await screen.findByText('Вы записаны')).toBeTruthy();
        expect(screen.getByText('Стрижка · Бермет · чт, 19 дек., 19:00–20:00 · 600 сом')).toBeTruthy();
    });

    test('«Изменить» cancels the draft and puts the request for another time into the field; slot taken says so', async () => {
        stream([
            { event: 'draft', data: { draft_id: 'd-1', expires_at: '2099-01-01T00:00:00Z', summary: SUMMARY } },
            { event: 'draft', data: { draft_id: 'd-2', expires_at: '2099-01-01T00:00:00Z', summary: SUMMARY } },
            { event: 'done', data: {} },
        ]);
        drafts['/api/public/salons/salon/assistant/drafts/d-1/cancel'] = { ok: true, status: 'cancelled' };
        drafts['/api/public/salons/salon/assistant/drafts/d-2/confirm'] = { ok: false, error: 'client_assistant_slot_taken' };
        renderChat();
        await openChat();
        fireEvent.changeText(screen.getByTestId('client-chat-input'), 'Хочу на завтра');
        fireEvent.press(screen.getByLabelText('Отправить'));

        const change = await screen.findAllByText('Изменить');
        fireEvent.press(change[0]);
        expect(await screen.findByText('Вы отказались от этой записи.')).toBeTruthy();
        expect(screen.getByTestId('client-chat-input').props.value).toBe('Подберите другое время вместо: Стрижка · Азамат · чт, 19 дек., 19:00–20:00 · 600 сом');
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/public/salons/salon/assistant/drafts/d-1/cancel', { method: 'POST', headers: {}, body: '{}' }));

        fireEvent.press(screen.getByText('Записаться'));
        expect(await screen.findByText('Это время уже заняли. Попросите чат подобрать другое.')).toBeTruthy();
    });

    test('the month limit and «unavailable» offer the usual booking and close the chat; other errors offer a retry', async () => {
        stream([], { kind: 'http', status: 429, body: { error: 'client_assistant_month_limit', message: 'x' } });
        renderChat();
        await openChat();
        fireEvent.press(screen.getByText('Мои записи'));
        expect(await screen.findByText('Лимит сообщений в этом чате на месяц исчерпан. Запишитесь обычным способом — это работает как всегда.')).toBeTruthy();
        fireEvent.press(screen.getByText('Записаться обычным способом'));
        await waitFor(() => expect(screen.queryByTestId('client-chat-input')).toBeNull());

        await openChat();
        stream([{ event: 'error', data: { code: 'client_assistant_unavailable', message: 'Чат временно недоступен, запишитесь обычным способом.' } }]);
        fireEvent.press(screen.getByText('Мои записи'));
        expect(await screen.findByText('Чат временно недоступен, запишитесь обычным способом.')).toBeTruthy();
        expect(screen.getByText('Записаться обычным способом')).toBeTruthy();

        stream([], { kind: 'http', status: 429, body: { error: 'client_assistant_busy', message: 'Чат ещё отвечает на ваше прошлое сообщение' } });
        fireEvent.press(screen.getByText('Мои записи'));
        expect(await screen.findByText('Чат ещё отвечает на ваше прошлое сообщение')).toBeTruthy();
        stream([{ event: 'delta', data: { text: 'Ваших записей нет.' } }, { event: 'done', data: {} }]);
        fireEvent.press(screen.getByText('Повторить'));
        expect(await screen.findByText('Ваших записей нет.')).toBeTruthy();
    });

    test('the history is kept for this viewer and salon; another viewer\'s is dropped', async () => {
        writeChatHistory(clientChatHistoryKey('ffffeeee', 'salon'), [{ role: 'user', content: 'чужое' }], chatHistoryGeneration());
        stream([{ event: 'delta', data: { text: 'Стрижка — 600 сом.' } }, { event: 'done', data: {} }]);
        const first = renderChat();
        await openChat();
        expect(readChatHistory(clientChatHistoryKey('ffffeeee', 'salon'))).toEqual([]);
        fireEvent.press(screen.getByText('Сколько стоит стрижка?'));
        expect(await screen.findByText('Стрижка — 600 сом.')).toBeTruthy();
        first.unmount();

        renderChat();
        await openChat();
        expect(screen.getByText('Стрижка — 600 сом.')).toBeTruthy();
        expect(screen.queryByText('Свободно сегодня вечером?')).toBeNull();
        expect(readChatHistory(clientChatHistoryKey(VIEWER, 'salon'))).toHaveLength(2);
    });

    test('«Записаться» twice sends one confirm; draft_busy keeps the card confirming and asks again', async () => {
        stream([
            { event: 'delta', data: { text: 'Готово.' } },
            { event: 'draft', data: { draft_id: 'd-9', expires_at: '2099-01-01T00:00:00Z', summary: SUMMARY } },
            { event: 'done', data: {} },
        ]);
        const confirmPath = '/api/public/salons/salon/assistant/drafts/d-9/confirm';
        const answers: unknown[] = [
            { ok: false, error: 'client_assistant_draft_busy', message: 'Запись уже оформляется' },
            { ok: true, booking_id: 'bk-9', already_confirmed: true },
        ];
        let release: () => void = () => undefined;
        const first = new Promise<void>((resolve) => { release = resolve; });
        api.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/public/salons/salon/assistant') return status;
            if (endpoint === confirmPath) {
                if (answers.length === 2) await first;
                return answers.shift();
            }
            return { ok: true };
        });
        renderChat();
        await openChat();
        fireEvent.press(screen.getByText('Свободно сегодня вечером?'));
        await screen.findByText('Готово.');
        const book = screen.getByTestId('client-chat-draft-book');
        fireEvent.press(book);
        fireEvent.press(book);
        await act(async () => release());
        expect(screen.queryByText('Запись уже оформляется')).toBeNull();
        expect(screen.getByTestId('client-chat-draft-book')).toBeTruthy();
        expect(await screen.findByText('Вы записаны', undefined, { timeout: 5000 })).toBeTruthy();
        expect(api.mock.calls.filter(([endpoint]) => endpoint === confirmPath)).toHaveLength(2);
    });

    test('after a sign-out clears the histories, the open chat no longer writes its conversation back', async () => {
        stream([{ event: 'delta', data: { text: 'Стрижка — 600 сом.' } }, { event: 'done', data: {} }]);
        renderChat();
        await openChat();
        clearChatHistories();
        fireEvent.press(screen.getByText('Сколько стоит стрижка?'));
        expect(await screen.findByText('Стрижка — 600 сом.')).toBeTruthy();
        expect(readChatHistory(clientChatHistoryKey(VIEWER, 'salon'))).toEqual([]);
    });

    test('«Остановить» stops the answer and keeps what arrived', async () => {
        let finish: (result: SseResult) => void = () => undefined;
        sse.mockImplementationOnce((request: SseRequest) => new Promise<SseResult>((resolve) => {
            request.onFrame({ event: 'delta', data: { text: 'Сейчас посмотрю' } });
            request.signal?.addEventListener('abort', () => resolve({ kind: 'aborted' }));
            finish = resolve;
        }));
        renderChat();
        await openChat();
        fireEvent.press(screen.getByText('Мои записи'));
        fireEvent.press(await screen.findByLabelText('Остановить'));
        expect(await screen.findByLabelText('Отправить')).toBeTruthy();
        expect(screen.getByText('Сейчас посмотрю')).toBeTruthy();
        await act(async () => finish({ kind: 'aborted' }));
    });
});

test('the words written on Home open the chat and are sent once; a guest is asked to sign in first', async () => {
    const guest = renderChat(false, 'Стрижка завтра');
    expect(await screen.findByText(/«Стрижка завтра»/)).toBeTruthy();
    expect(sse).not.toHaveBeenCalled();
    guest.unmount();

    stream([{ event: 'delta', data: { text: 'Есть 18:00.' } }]);
    renderChat(true, 'Стрижка завтра');
    expect(await screen.findByText('Есть 18:00.')).toBeTruthy();
    expect(sse).toHaveBeenCalledTimes(1);
    expect(sse.mock.calls[0][0].body).toMatchObject({ messages: [{ role: 'user', content: 'Стрижка завтра' }] });
});

test('found times are buttons under the last answer; a tap asks for that time', async () => {
    stream([{ event: 'slots', data: { tz: 'Asia/Bishkek', starts: ['2030-12-19T04:00:00Z'] } }, { event: 'delta', data: { text: 'Есть время.' } }]);
    renderChat(true, 'Когда свободно?');
    const slot = await screen.findByTestId('client-chat-slot-0');
    stream([{ event: 'delta', data: { text: 'Готовлю.' } }]);
    fireEvent.press(slot);
    expect(await screen.findByText('Готовлю.')).toBeTruthy();
    const body = sse.mock.calls[1][0].body as { messages: { content: string }[] };
    expect(body.messages.at(-1)?.content).toMatch(/^Запишите меня: .*10:00$/);
    expect(screen.queryByTestId('client-chat-slot-0')).toBeNull();
});

test('a visitor without an account chats; «Войти и записаться» keeps the card through the sign-in', async () => {
    const token = 'ef'.repeat(32);
    status = { ok: true, enabled: true, viewer: null, guest_token: token };
    const client = createTestQueryClient();
    const tree = (signedIn: boolean) => (
        <QueryClientProvider client={client}>
            <NavigationSessionProvider value={{ session: signedIn ? session : null, hasSession: signedIn }}>
                <ClientBookingChat slug="salon" />
            </NavigationSessionProvider>
        </QueryClientProvider>
    );
    const view = render(tree(false));
    await openChat();
    expect(screen.queryByText('Мои записи')).toBeNull();
    stream([{ event: 'draft', data: { draft_id: 'd9', expires_at: new Date(Date.now() + 600_000).toISOString(), summary: SUMMARY } }]);
    fireEvent.press(screen.getByText('Свободно сегодня вечером?'));
    fireEvent.press(await screen.findByText('Войти и записаться'));
    expect(sse.mock.calls[0][0].headers).toEqual({ 'X-Kezek-Chat-Guest': token });
    expect(mockNavigate).toHaveBeenCalledWith('Auth', { screen: 'SignIn' });

    status = { ok: true, enabled: true, viewer: VIEWER, guest_token: null };
    drafts['/api/public/salons/salon/assistant/drafts/d9/confirm'] = { ok: true, booking_id: 'b-9' };
    view.rerender(tree(true));
    expect(await screen.findByTestId('client-chat-signed-in')).toBeTruthy();
    fireEvent.press(screen.getByTestId('client-chat-draft-book'));
    expect(await screen.findByText('Вы записаны')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/api/public/salons/salon/assistant/drafts/d9/confirm', expect.objectContaining({ headers: { 'X-Kezek-Chat-Guest': token } }));
});

test.each([['a guest', false, 'client-chat-limit-sign-in'], ['a signed-in client', true, 'client-chat-retry']] as const)('a message of %s is refused with 401', async (_name, signedIn, button) => {
    status = signedIn ? { ok: true, enabled: true, viewer: VIEWER } : { ok: true, enabled: true, viewer: null, guest_token: 'ef'.repeat(32) };
    renderChat(signedIn);
    await openChat();
    stream([], { kind: 'http', status: 401, body: { error: 'auth', message: 'Войдите, чтобы записаться в чате.' } } as SseResult);
    fireEvent.press(screen.getByText('Свободно сегодня вечером?'));
    expect(await screen.findByText('Войдите, чтобы записаться в чате.')).toBeTruthy();
    expect(screen.getByTestId(button)).toBeTruthy();
    if (signedIn) return;
    fireEvent.press(screen.getByTestId(button));
    expect(mockNavigate).toHaveBeenCalledWith('Auth', { screen: 'SignIn' });
});

test('the client\'s own bookings are buttons under the answer that open them', async () => {
    stream([{ event: 'bookings', data: { tz: 'Asia/Bishkek', items: [{ id: 'b-1', start: '2030-12-19T04:00:00Z' }] } }, { event: 'delta', data: { text: 'Вы записаны.' } }]);
    renderChat(true, 'Мои записи');
    const button = await screen.findByTestId('client-chat-booking-b-1');
    expect(screen.getByText(/^Открыть: .*10:00$/)).toBeTruthy();
    fireEvent.press(button);
    expect(mockNavigate).toHaveBeenCalledWith('BookingDetails', expect.objectContaining({ id: 'b-1' }));
});

describe('«Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7)', () => {
    it('calls a person after a confirmation, writes to them and goes back to the bot', async () => {
        const at = '2026-12-20T06:00:00Z';
        let thread: { id: string; status: string; unread: boolean; messages: unknown[] } | null = null;
        const base = '/api/public/salons/salon/assistant';
        api.mockImplementation((async (endpoint: string, init?: RequestInit) => {
            if (endpoint === base) return { ok: true, enabled: true, viewer: VIEWER, staff_chat: { enabled: true, open: false } };
            const text = init?.body ? JSON.parse(String(init.body)).text : null;
            if (endpoint === `${base}/staff` && text) thread = { id: 't1', status: 'open', unread: false, messages: [{ id: 1, author: 'client', text, at, before_call: false }] };
            if (endpoint === `${base}/staff/messages`) thread = { ...thread!, messages: [...thread!.messages, { id: 2, author: 'client', text, at, before_call: false }] };
            return { ok: true, thread };
        }) as typeof apiRequest);
        renderChat();
        fireEvent.press(await screen.findByTestId('client-chat-open'));
        fireEvent.press(await screen.findByTestId('client-chat-staff'));
        fireEvent.press(await screen.findByTestId('client-chat-staff-call'));
        expect(await screen.findByTestId('client-chat-staff-status')).toBeTruthy();
        fireEvent.changeText(screen.getByTestId('client-chat-input'), 'Вы там?');
        fireEvent.press(screen.getByTestId('client-chat-send'));
        expect(await screen.findByText('Вы там?')).toBeTruthy();
        expect(sse).not.toHaveBeenCalled();
        fireEvent.press(screen.getByTestId('client-chat-staff-back'));
        await waitFor(() => expect(screen.queryByTestId('client-chat-staff-status')).toBeNull());
        expect(api).toHaveBeenCalledWith(`${base}/staff/close`, expect.anything());
    });

    it('the notice opens the conversation on a page that is open already; closed again, the next notice opens it (B-129)', async () => {
        const base = '/api/public/salons/salon/assistant';
        const thread = { id: 't1', status: 'open', unread: true, messages: [{ id: 1, author: 'staff', text: 'Ждём вас в 18:00', at: '2026-12-20T06:00:00Z', before_call: false }] };
        api.mockImplementation((async (endpoint: string) => (endpoint === base
            ? { ok: true, enabled: true, viewer: VIEWER, staff_chat: { enabled: true, open: true } } : { ok: true, thread })) as typeof apiRequest);
        const client = createTestQueryClient();
        const page = (notice: boolean) => (
            <QueryClientProvider client={client}>
                <NavigationSessionProvider value={{ session, hasSession: true }}>
                    <ClientBookingChat slug="salon" openStaffChat={notice} />
                </NavigationSessionProvider>
            </QueryClientProvider>
        );
        const view = render(page(false));
        await screen.findByTestId('client-chat-entry');
        expect(screen.queryByText('Ждём вас в 18:00')).toBeNull();
        for (const time of [1, 2]) {
            view.rerender(page(true));
            expect(await screen.findByText('Ждём вас в 18:00')).toBeTruthy();
            expect(mockSetParams).toHaveBeenCalledTimes(time);
            view.rerender(page(false));
            fireEvent.press(screen.getByLabelText('Закрыть'));
            await waitFor(() => expect(screen.queryByText('Ждём вас в 18:00')).toBeNull());
        }
    });
});
