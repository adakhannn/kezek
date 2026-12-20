/** «Сообщения» (docs/assistant/ASSISTANT.md §v7) in the app: the list, a conversation, the pushes and their links. */
import React from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { apiRequest } from '../../../lib/api';
import { bookingUrlFromNotification } from '../../../lib/pushNotifications';
import { linking } from '../../../navigation/linking';
import ManageMessagesScreen from '../../../screens/manage/messages/ManageMessagesScreen';
import ManageMessageThreadScreen from '../../../screens/manage/messages/ManageMessageThreadScreen';
import { createTestQueryClient } from '../../testQueryClient';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
const mockNavigate = jest.fn();
const mockRoute = { params: {} as Record<string, unknown> };
jest.mock('@react-navigation/native', () => ({
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => mockRoute,
}));

const BIZ = '7d9f1c2e-3b4a-4c5d-8e6f-0a1b2c3d4e5f';
const THREAD = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const at = '2026-12-20T06:00:00Z';
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
let thread: { id: string; status: string; closed_by: string | null; client_name: string; messages: unknown[] };
const show = (element: React.ReactElement) => render(<QueryClientProvider client={createTestQueryClient()}>{element}</QueryClientProvider>);

beforeEach(() => {
    jest.clearAllMocks();
    thread = { id: THREAD, status: 'open', closed_by: null, client_name: 'Айша', messages: [{ id: 1, author: 'client', text: 'Нужен человек', at, before_call: false }] };
    api.mockImplementation((async (path: string, init?: RequestInit) => {
        if (path.startsWith('/api/client-chats?')) return { enabled: true, waiting: 1, threads: [{ id: THREAD, status: 'open', waiting: true, last_at: at, client_name: 'Айша', preview: 'Нужен человек' }] };
        if (path.endsWith('/messages')) thread = { ...thread, messages: [...thread.messages, { id: 2, author: 'staff', text: JSON.parse(String(init?.body)).text, at, before_call: false, name: 'Айгуль' }] };
        if (path.endsWith('/close')) thread = { ...thread, status: 'closed', closed_by: 'staff' };
        return { thread };
    }) as typeof apiRequest);
});

it('the list opens a conversation', async () => {
    mockRoute.params = { bizId: BIZ };
    show(<ManageMessagesScreen />);
    fireEvent.press(await screen.findByTestId('messages-row-0'));
    expect(screen.getByText('Ждёт ответа')).toBeTruthy();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('ManageMessageThread', { bizId: BIZ, threadId: THREAD }));
});

it('answers and finishes', async () => {
    mockRoute.params = { bizId: BIZ, threadId: THREAD };
    show(<ManageMessageThreadScreen />);
    fireEvent.changeText(await screen.findByTestId('message-thread-input'), ' Здравствуйте! ');
    fireEvent.press(screen.getByTestId('message-thread-send'));
    expect(await screen.findByText('Здравствуйте!')).toBeTruthy();
    expect(api).toHaveBeenCalledWith(`/api/client-chats/${THREAD}/messages`, expect.objectContaining({ body: JSON.stringify({ text: 'Здравствуйте!' }) }));
    fireEvent.press(screen.getByTestId('message-thread-finish'));
    expect(await screen.findByTestId('message-thread-ended')).toBeTruthy();
    expect(screen.queryByTestId('message-thread-input')).toBeNull();
});

it('the pushes lead to the conversation and to the chat of the business; a malformed one nowhere', () => {
    const url = (data: unknown) => bookingUrlFromNotification({ notification: { request: { content: { data } } } } as never);
    const { getStateFromPath } = jest.requireActual('@react-navigation/native') as typeof import('@react-navigation/native');
    const last = (link: string | null) => getStateFromPath(String(link).replace('kezek://', ''), linking.config as never)?.routes.at(-1);
    expect(last(url({ type: 'client_chat', bizId: BIZ, threadId: THREAD }))).toMatchObject({ name: 'ManageMessageThread', params: { bizId: BIZ, threadId: THREAD } });
    expect(last(url({ type: 'client_chat_reply', slug: 'test-2' }))).toMatchObject({ name: 'Business', params: { slug: 'test-2', chat: 'staff' } });
    expect([url({ type: 'client_chat', bizId: BIZ, threadId: '../x' }), url({ type: 'client_chat_reply', slug: '../x' })]).toEqual([null, null]);
});
