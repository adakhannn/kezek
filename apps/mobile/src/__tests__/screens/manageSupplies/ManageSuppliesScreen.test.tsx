/**
 * «Закупки» of a manager (supplies SPEC §3, CONTRACT §3, §8, ARCH_REVIEW B4/I7/I8): the checklist (tap = bought,
 * shown at once), marks queued offline and replayed once, start / stop / finish by round id and blocked while
 * marks wait, the finish with the suggested next date, settings, history, polling and the Business tab entry.
 */
import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { useNetworkState } from 'expo-network';
import * as SecureStore from 'expo-secure-store';

import { apiRequest } from '../../../lib/api';
import { resetSupplyOpsForTests } from '../../../lib/suppliesOpQueue';
import { ManageSuppliesHistoryScreen, ManageSuppliesRoundScreen } from '../../../screens/manageSupplies/ManageSuppliesHistoryScreen';
import ManageSuppliesScreen from '../../../screens/manageSupplies/ManageSuppliesScreen';
import { parseTotalAmount } from '../../../screens/manageSupplies/ManageSuppliesSheets';
import { SUPPLIES_POLL_MS, supplyPollInterval } from '../../../screens/supplies/StaffSuppliesScreen';
import { useSuppliesEntry } from '../../../screens/supplies/useSuppliesEntry';
import { holdDate } from '../../heldDate';
import { createTestQueryClient } from '../../testQueryClient';
import { boardResponse, httpError, supplyItem, supplyRound } from '../suppliesFixtures';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined) }));
jest.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'owner-user' } }) }));
const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> = { bizId: 'biz-1', bizName: 'Low Fade' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));
const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

// The «today» of the boards (suppliesFixtures).
holdDate('2026-12-09T06:00:00Z');

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const network = useNetworkState as jest.Mock;
const BASE = '/api/dashboard/supplies';
const ok = (data: unknown) => ({ ok: true, data });

type Handler = (endpoint: string, options?: RequestInit) => unknown;
function mockApi(handler: Handler) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        const result = handler(endpoint, options);
        if (result instanceof Error) throw result;
        return result as never;
    });
}
const calls = (method: string, path: string) => api.mock.calls.filter(([endpoint, options]) => endpoint === `${BASE}${path}` && (options?.method ?? 'GET') === method);
const bodyOf = (method: string, path: string, index = 0) => JSON.parse(String(calls(method, path)[index]?.[1]?.body ?? 'null'));

const tree = (node: React.ReactElement, client = createTestQueryClient()) => <QueryClientProvider client={client}>{node}</QueryClientProvider>;

const online = (value: boolean) => network.mockReturnValue({ isConnected: value, isInternetReachable: value, type: value ? 'WIFI' : 'NONE' });

const managerBoard = (overrides: Parameters<typeof boardResponse>[0] = {}, branches?: Parameters<typeof boardResponse>[1]) =>
    boardResponse({ canManage: true, canAdd: true, ...overrides }, branches);

/** A status route that echoes the mark. */
const statusEcho = (items: ReturnType<typeof supplyItem>[]) => (endpoint: string, options?: RequestInit) => {
    const match = endpoint.match(/\/items\/([^/]+)\/status$/);
    if (!match) return undefined;
    const item = items.find((candidate) => candidate.id === match[1]);
    return ok({ item: { ...item, status: JSON.parse(String(options?.body)).status }, replayed: false });
};

beforeEach(() => {
    jest.clearAllMocks();
    resetSupplyOpsForTests();
    online(true);
    mockParams = { bizId: 'biz-1', bizName: 'Low Fade' };
    mockConfirm.mockResolvedValue(true);
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
    (SecureStore.deleteItemAsync as jest.Mock).mockResolvedValue(undefined);
});

afterAll(() => online(true));

test('the checklist is ordered out, low, none, then by name while shopping; tapping marks bought at once with a client op id', async () => {
    const items = [
        supplyItem({ id: 'c', name: 'Шампунь' }),
        supplyItem({ id: 'b', name: 'Фольга', urgency: 'low' }),
        supplyItem({ id: 'a', name: 'Бритвы' }),
        supplyItem({ id: 'd', name: 'Гель', urgency: 'out' }),
    ];
    const echo = statusEcho(items);
    const pendingMarks: (() => void)[] = [];
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        if (endpoint === BASE) return ok(managerBoard({ round: supplyRound({ status: 'shopping' }), items })) as never;
        if (endpoint.endsWith('/status')) return new Promise((resolve) => { pendingMarks.push(() => resolve(echo(endpoint, options))); }) as never;
        return ok({}) as never;
    });
    render(tree(<ManageSuppliesScreen />));

    await screen.findByText('Шампунь', {}, { timeout: 5000 });
    const order = screen.getAllByTestId(/^supply-item-[a-d]$/).map((node) => node.props.testID);
    expect(order).toEqual(['supply-item-d', 'supply-item-b', 'supply-item-a', 'supply-item-c']);
    expect(screen.getByText('Идёт закупка')).toBeTruthy();
    // While shopping the round shows progress, not «0 пунктов».
    expect(screen.getByText('Куплено 0 из 4 · закончилось: 1')).toBeTruthy();

    fireEvent.press(screen.getByTestId('supply-item-a-press'));
    // Shown as bought before the server answers.
    await waitFor(() => expect(screen.getByTestId('supply-item-a-press').props.accessibilityState).toMatchObject({ checked: true }));
    await waitFor(() => expect(calls('POST', '/items/a/status')).toHaveLength(1));
    expect(bodyOf('POST', '/items/a/status')).toEqual({ status: 'bought', clientOpId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    pendingMarks.forEach((resolve) => resolve());
    await waitFor(() => expect(screen.getByTestId('supply-item-a-press').props.accessibilityState).toMatchObject({ checked: true }));
});

test('offline: the mark is queued and shown, start is blocked; back online it is replayed exactly once', async () => {
    const items = [supplyItem({ id: 'a', name: 'Бритвы' }), supplyItem({ id: 'b', name: 'Гель' })];
    const echo = statusEcho(items);
    mockApi((endpoint, options) => (endpoint === BASE ? ok(managerBoard({ items })) : echo(endpoint, options) ?? ok({})));
    online(false);
    const client = createTestQueryClient();
    const view = render(tree(<ManageSuppliesScreen />, client));

    fireEvent.press(await screen.findByTestId('supply-item-a-press', {}, { timeout: 5000 }));

    expect(await screen.findByText('1 отметка отправится, когда появится связь')).toBeTruthy();
    expect(screen.getByText('Ждёт связи')).toBeTruthy();
    expect(screen.getByTestId('supply-item-a-press').props.accessibilityState).toMatchObject({ checked: true });
    expect(calls('POST', '/items/a/status')).toHaveLength(0);
    expect(screen.getByTestId('supplies-start').props.accessibilityState).toMatchObject({ disabled: true });

    online(true);
    view.rerender(tree(<ManageSuppliesScreen />, client));

    await waitFor(() => expect(calls('POST', '/items/a/status')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText('Ждёт связи')).toBeNull());
    view.rerender(tree(<ManageSuppliesScreen />, client));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls('POST', '/items/a/status')).toHaveLength(1);
    expect(screen.getByTestId('supplies-start').props.accessibilityState).toMatchObject({ disabled: false });
});

test('a mark refused for good (409 round done) is dropped with a toast and the list is read again', async () => {
    const items = [supplyItem({ id: 'a', name: 'Бритвы' })];
    mockApi((endpoint) => (endpoint === BASE ? ok(managerBoard({ items })) : endpoint.endsWith('/status') ? httpError(409, 'supply_round_done') : ok({})));
    render(tree(<ManageSuppliesScreen />));

    fireEvent.press(await screen.findByTestId('supply-item-a-press', {}, { timeout: 5000 }));

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Отметка «Бритвы» не сохранена: Эта закупка уже завершена. Список обновлён.', 'warning'));
    await waitFor(() => expect(calls('GET', '').length).toBeGreaterThanOrEqual(2));
});

test('start names the round; start is disabled with nothing pending', async () => {
    mockApi((endpoint) => (endpoint === BASE ? ok(managerBoard({ items: [supplyItem()] })) : ok({ round: supplyRound({ status: 'shopping' }) })));
    const first = render(tree(<ManageSuppliesScreen />));

    fireEvent.press(await screen.findByTestId('supplies-start', {}, { timeout: 5000 }));
    await waitFor(() => expect(calls('POST', '/round/start')).toHaveLength(1));
    expect(bodyOf('POST', '/round/start')).toEqual({ branchId: 'branch-1', roundId: 'round-1' });
    expect(mockShowToast).toHaveBeenCalledWith('Закупка началась. Отмечайте купленное.', 'success');
    first.unmount();

    // The synthetic round of an untouched branch (id null) cannot be started either.
    mockApi((endpoint) => (endpoint === BASE ? ok(managerBoard({ round: supplyRound({ id: null }), items: [] })) : ok({})));
    render(tree(<ManageSuppliesScreen />));
    expect((await screen.findByTestId('supplies-start', {}, { timeout: 5000 })).props.accessibilityState).toMatchObject({ disabled: true });
});

test('finish sends the round id, the total and the suggested next date; stop asks first and keeps the marks', async () => {
    const items = [supplyItem({ id: 'a', status: 'bought' }), supplyItem({ id: 'b', name: 'Гель' })];
    mockApi((endpoint) => {
        if (endpoint === BASE) return ok(managerBoard({ round: supplyRound({ status: 'shopping', suggestedNextDate: '2026-12-25' }), items }));
        if (endpoint === `${BASE}/round/finish`) return ok({ finishedRound: {}, round: supplyRound({ id: 'round-2' }), carried: 1, repeat: false });
        return ok({ round: supplyRound() });
    });
    render(tree(<ManageSuppliesScreen />));

    fireEvent.press(await screen.findByTestId('supplies-finish', {}, { timeout: 5000 }));
    expect(await screen.findByText('В следующую закупку перейдёт 1 пункт')).toBeTruthy();
    expect(screen.getByText('Пт, 25 декабря 2026')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('supplies-finish-amount'), '1 250,50');
    fireEvent.press(screen.getByTestId('supplies-finish-submit'));

    await waitFor(() => expect(calls('POST', '/round/finish')).toHaveLength(1));
    expect(bodyOf('POST', '/round/finish')).toEqual({ branchId: 'branch-1', roundId: 'round-1', totalAmount: 1250.5, nextDate: '2026-12-25' });
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Закупка завершена. Перенесён 1 пункт', 'success'));

    fireEvent.press(screen.getByTestId('supplies-stop'));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Отменить закупку?' })));
    await waitFor(() => expect(calls('POST', '/round/stop')).toHaveLength(1));
    expect(bodyOf('POST', '/round/stop')).toEqual({ branchId: 'branch-1', roundId: 'round-1' });
});

test('«Не нашёл» and remove with «Отменить» from the item actions; settings toggles save', async () => {
    const items = [supplyItem({ id: 'a', name: 'Бритвы' })];
    const echo = statusEcho(items);
    mockApi((endpoint, options) => (endpoint === BASE ? ok(managerBoard({ items })) : echo(endpoint, options) ?? ok({ settings: {} })));
    render(tree(<ManageSuppliesScreen />));

    fireEvent.press(await screen.findByTestId('supply-item-a-more', {}, { timeout: 5000 }));
    fireEvent.press(screen.getByTestId('supply-action-not_found'));
    await waitFor(() => expect(calls('POST', '/items/a/status')).toHaveLength(1));
    expect(bodyOf('POST', '/items/a/status').status).toBe('not_found');

    fireEvent.press(screen.getByTestId('supply-item-a-more'));
    fireEvent.press(screen.getByTestId('supply-action-remove'));
    fireEvent.press(await screen.findByTestId('supplies-undo'));
    await waitFor(() => expect(calls('POST', '/items/a/status')).toHaveLength(3));
    expect([1, 2].map((index) => bodyOf('POST', '/items/a/status', index).status)).toEqual(['removed', 'pending']);

    fireEvent.press(screen.getByTestId('supplies-staff-can-add'));
    await waitFor(() => expect(calls('PUT', '/settings')).toHaveLength(1));
    expect(bodyOf('PUT', '/settings')).toEqual({ staffCanAdd: false });
});

test('a push names the branch: the board of that branch is read; inactive branches are read-only', async () => {
    mockParams = { bizId: 'biz-1', branch: 'branch-2' };
    const branches = [{ id: 'branch-1', name: 'Центр', isActive: true }, { id: 'branch-2', name: 'Юг', isActive: false }];
    mockApi((endpoint) => (endpoint === `${BASE}?branchId=branch-2`
        ? ok(boardResponse({ canManage: true, items: [supplyItem()] }, branches, 'branch-2'))
        : ok({})));
    render(tree(<ManageSuppliesScreen />));

    expect(await screen.findByText('Филиал закрыт — список только для просмотра.', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('Юг (закрыт)')).toBeTruthy();
    expect(screen.queryByTestId('supplies-start')).toBeNull();
    expect(screen.queryByTestId('supplies-add')).toBeNull();
});

test('the list is polled every 15 s only while shopping and on screen', () => {
    const shopping = boardResponse({ round: supplyRound({ status: 'shopping' }) });
    expect(supplyPollInterval(shopping, true)).toBe(SUPPLIES_POLL_MS);
    expect(SUPPLIES_POLL_MS).toBe(15_000);
    expect(supplyPollInterval(shopping, false)).toBe(false);
    expect(supplyPollInterval(boardResponse(), true)).toBe(false);
    expect(supplyPollInterval(undefined, true)).toBe(false);
});

test('the total amount accepts spaces and a comma, refuses negatives and more than 10 000 000', () => {
    expect(parseTotalAmount('')).toBeNull();
    expect(parseTotalAmount('1 250,5')).toBe(1250.5);
    expect(parseTotalAmount('10000000')).toBe(10_000_000);
    expect(parseTotalAmount('10000001')).toBe('invalid');
    expect(parseTotalAmount('-5')).toBe('invalid');
    expect(parseTotalAmount('abc')).toBe('invalid');
});

test('history lists finished rounds and opens one', async () => {
    mockParams = { bizId: 'biz-1', branchId: 'branch-1', branchName: 'Центр', tz: 'Asia/Bishkek' };
    const finished = { ...supplyRound({ id: 'old', status: 'done', finishedAt: '2026-12-01T10:00:00Z', totalAmount: 4500 }), finishedByName: 'Аза', boughtCount: 8, carriedCount: 2, removedCount: 0 };
    mockApi((endpoint) => (endpoint === `${BASE}/history?branchId=branch-1` ? ok({ rounds: [finished], hasMore: false }) : ok({})));
    const first = render(tree(<ManageSuppliesHistoryScreen />));

    expect(await screen.findByText('Закупка 1 дек.', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('куплено: 8 · перенесено: 2 · 4 500 сом')).toBeTruthy();
    fireEvent.press(screen.getByTestId('supplies-history-old'));
    expect(mockNavigate).toHaveBeenCalledWith('ManageSuppliesRound', expect.objectContaining({ bizId: 'biz-1', roundId: 'old' }));
    first.unmount();

    mockParams = { bizId: 'biz-1', roundId: 'old', tz: 'Asia/Bishkek' };
    mockApi((endpoint) => (endpoint === `${BASE}/history/old`
        ? ok({ round: finished, items: [supplyItem({ id: 'x', name: 'Гель', status: 'bought' }), supplyItem({ id: 'y', name: 'Фольга', status: 'carried' })] })
        : ok({})));
    render(tree(<ManageSuppliesRoundScreen />));
    expect(await screen.findByText('Гель', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('Перенесено в следующую')).toBeTruthy();
    expect(screen.getByText('Завершил(а): Аза')).toBeTruthy();
});

describe('the «Закупки» entry (ARCH_REVIEW I7)', () => {
    function Probe() {
        const entry = useSuppliesEntry({ kind: 'manager', bizId: 'biz-1' });
        return <Text testID="probe">{entry.visible ? 'shown' : 'hidden'}</Text>;
    }
    const probe = async (result: unknown) => {
        mockApi(() => result);
        const view = render(tree(<Probe />));
        await waitFor(() => expect(api).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 20));
        const text = screen.getByTestId('probe').props.children;
        view.unmount();
        api.mockClear();
        return text;
    };

    test('hidden on 503 service_unavailable and an older server\'s 404, shown otherwise', async () => {
        expect(await probe(ok(managerBoard()))).toBe('shown');
        expect(await probe(httpError(503, 'service_unavailable'))).toBe('hidden');
        expect(await probe(httpError(404, 'Not Found'))).toBe('hidden');
        expect(await probe(httpError(403, 'forbidden'))).toBe('shown');
    });
});
