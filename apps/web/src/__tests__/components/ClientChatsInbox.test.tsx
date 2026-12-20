/** @jest-environment jsdom */
/** «Сообщения» of the team (docs/assistant/ASSISTANT.md §v7): the list, a conversation, the answer, the end, a refusal. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ClientChatsInbox } from '@/components/clientChat/ClientChatsInbox';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

const at = '2026-12-20T06:00:00Z';
const message = (id: number, author: string, text: string, before = false, name?: string) => ({ id, author, text, at, before_call: before, name });
let thread = { id: 't1', status: 'open', client_name: 'Айша', closed_by: null as string | null, messages: [message(1, 'assistant', 'Бот ответил', true), message(2, 'client', 'Нужен человек')] };
let threads: unknown[] = [];
let refuse: string | null = null;
const fetchMock = jest.fn(async (path: string, init?: RequestInit) => {
    const json = (body: unknown, ok = true) => ({ ok, json: async () => body });
    if (path.startsWith('/api/client-chats?')) return json({ ok: true, enabled: threads.length > 0, waiting: threads.length, threads });
    if (refuse && init?.method === 'POST') return json({ ok: false, message: refuse }, false);
    if (path.endsWith('/messages')) thread = { ...thread, messages: [...thread.messages, message(3, 'staff', JSON.parse(String(init?.body)).text, false, 'Айгуль')] };
    if (path.endsWith('/close')) thread = { ...thread, status: 'closed', closed_by: 'staff' };
    return json({ ok: true, thread });
});

beforeEach(() => {
    fetchMock.mockClear();
    refuse = null;
    threads = [{ id: 't1', status: 'open', waiting: true, last_at: at, client_name: 'Айша', preview: 'Нужен человек' }];
    (global as unknown as { fetch: unknown }).fetch = fetchMock;
});

test('open, answer, finish', async () => {
    render(<ClientChatsInbox bizId="b1" />);
    const item = await screen.findByTestId('client-chats-item');
    expect(item.textContent).toContain('Ждёт ответа');
    fireEvent.click(item);
    expect(await screen.findByText('Бот ответил')).toBeTruthy();
    expect(screen.getByText('Позвали сотрудника')).toBeTruthy();
    const input = screen.getByTestId('client-chats-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: ' Здравствуйте! ' } });
    fireEvent.click(screen.getByTestId('client-chats-send'));
    expect(await screen.findByText(/Айгуль ·/)).toBeTruthy();
    expect(screen.getByText('Здравствуйте!', { selector: 'p' })).toBeTruthy();
    await waitFor(() => expect(input.value).toBe(''));
    fireEvent.click(screen.getByTestId('client-chats-close'));
    expect((await screen.findByTestId('client-chats-ended')).textContent).toBe('Разговор завершён.');
    expect(screen.queryByTestId('client-chats-input')).toBeNull();
});

test('a refused answer keeps the text and says why', async () => {
    thread = { ...thread, status: 'open', closed_by: null };
    render(<ClientChatsInbox bizId="b1" initialThreadId="t1" />);
    const input = await screen.findByTestId('client-chats-input') as HTMLTextAreaElement;
    refuse = 'Этот разговор уже завершён.';
    fireEvent.change(input, { target: { value: 'Да' } });
    fireEvent.click(screen.getByTestId('client-chats-send'));
    expect(await screen.findByText(refuse)).toBeTruthy();
    expect(input.value).toBe('Да');
});

test('nothing yet, and off', async () => {
    threads = [];
    render(<ClientChatsInbox bizId="b1" />);
    expect(await screen.findByText('Сообщений пока нет')).toBeTruthy();
    expect(screen.getByTestId('client-chats-off')).toBeTruthy();
});
