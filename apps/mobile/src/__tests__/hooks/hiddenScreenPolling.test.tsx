/** A screen under another one asks the server nothing; back on top it goes on (audit M3, tests M21). */
import React from 'react';
import { act, render } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import { useStaffChat } from '../../screens/business/chat/useStaffChat';
import ManageFinanceScreen from '../../screens/manage/finance/ManageFinanceScreen';
import ManageMessagesScreen from '../../screens/manage/messages/ManageMessagesScreen';
import ManageMessageThreadScreen from '../../screens/manage/messages/ManageMessageThreadScreen';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

const mockListeners = { focus: new Set<() => void>(), blur: new Set<() => void>() };
const mockNavigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    isFocused: () => true,
    addListener: (event: 'focus' | 'blur', listener: () => void) => {
        mockListeners[event].add(listener);
        return () => mockListeners[event].delete(listener);
    },
};
jest.mock('@react-navigation/native', () => ({
    ...jest.requireActual('@react-navigation/native'),
    useNavigation: () => mockNavigation,
    useRoute: () => ({ params: { bizId: 'biz-1', bizName: 'Low Fade', tz: 'Asia/Bishkek', threadId: 'thread-1' } }),
}));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const AT = '2026-12-20T06:00:00Z';
const THREAD = { id: 'thread-1', status: 'open', closed_by: null, client_name: 'Айша', created_at: AT, unread: false, messages: [{ id: 1, author: 'client', text: 'Нужен человек', at: AT, before_call: false }] };
const STATS = { totalAmount: 0, totalMaster: 0, totalSalon: 0, totalConsumables: 0, totalLateMinutes: 0, totalShifts: 0, totalOpenShifts: 0, totalClosedShifts: 0 };

function ClientChat() {
    useStaffChat({ slug: 'low-fade', userId: 'user-1', active: true, failedText: 'failed' });
    return null;
}

beforeEach(() => {
    jest.useFakeTimers();
    mockListeners.focus.clear();
    mockListeners.blur.clear();
    api.mockReset().mockImplementation((async (path: string) => {
        if (path === '/me/current-business') return { ok: true };
        if (path.startsWith('/api/dashboard/finance')) return { ok: true, data: { dateFrom: '2026-12-22', branches: [], totalStats: STATS, staffStats: [] } };
        if (path.startsWith('/api/client-chats?')) return { enabled: true, waiting: 0, threads: [{ id: 'thread-1', status: 'open', waiting: false, last_at: AT, client_name: 'Айша', preview: 'x' }] };
        return { thread: THREAD };
    }) as typeof apiRequest);
});
afterEach(() => jest.useRealTimers());

test.each([
    ['finance of the day', ManageFinanceScreen, '/api/dashboard/finance'],
    ['the list of conversations', ManageMessagesScreen, '/api/client-chats?'],
    ['a conversation of the business', ManageMessageThreadScreen, '/api/client-chats/thread-1'],
    ['the client\'s chat with the salon', ClientChat, ''],
])('%s', async (_name, Screen: React.ComponentType, path) => {
    const calls = () => api.mock.calls.filter(([url]) => url.startsWith(path)).length;
    const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
    const fire = (event: 'focus' | 'blur') => act(async () => { mockListeners[event].forEach((listener) => listener()); });
    const client = createTestQueryClient();
    const view = render(<QueryClientProvider client={client}><Screen /></QueryClientProvider>);

    await wait(100);
    const first = calls();
    expect(first).toBeGreaterThan(0);
    await wait(125_000);
    const shown = calls();
    expect(shown).toBeGreaterThan(first);

    await fire('blur');
    await wait(600_000);
    expect(calls()).toBe(shown);

    await fire('focus');
    await wait(125_000);
    expect(calls()).toBeGreaterThan(shown);
    view.unmount();
    client.clear();
});
