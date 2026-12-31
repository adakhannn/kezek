/**
 * «Закупки» of the master (supplies SPEC §2, §7; CONTRACT §3, §8): the branch list, adding with «Тоже нужно» on a
 * 409 duplicate, own items (edit, remove with «Отменить», restore), read-only and «Идёт закупка» states, the
 * calm state of a server without the feature, the branch picker only for several branches.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';

import { apiRequest } from '../../../lib/api';
import { supabase } from '../../../lib/supabase';
import { resetSupplyOpsForTests } from '../../../lib/suppliesOpQueue';
import StaffSuppliesScreen from '../../../screens/supplies/StaffSuppliesScreen';
import { holdDate } from '../../heldDate';
import { staffCard, staffCardsQuery } from '../../staffCards';
import { createTestQueryClient } from '../../testQueryClient';
import { boardResponse, httpError, supplyItem, supplyRound } from '../suppliesFixtures';

jest.mock('../../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'master-user' } }) }));
const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> | undefined;
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
    useRoute: () => ({ params: mockParams }),
}));
const mockConfirm = jest.fn();
const mockShowToast = jest.fn();
jest.mock('../../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

// The «today» of the boards (suppliesFixtures).
holdDate('2026-12-09T06:00:00Z');

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const from = supabase.from as jest.Mock;
const BASE = '/api/staff/me/supplies';

type Handler = (endpoint: string, options?: RequestInit) => unknown;
function mockApi(handler: Handler) {
    api.mockImplementation(async (endpoint: string, options?: RequestInit) => {
        const result = handler(endpoint, options);
        if (result instanceof Error) throw result;
        return result as never;
    });
}
const ok = (data: unknown) => ({ ok: true, data });
const calls = (method: string, path: string) => api.mock.calls.filter(([endpoint, options]) => endpoint === `${BASE}${path}` && (options?.method ?? 'GET') === method);
const bodyOf = (method: string, path: string, index = 0) => JSON.parse(String(calls(method, path)[index]?.[1]?.body ?? 'null'));

const renderScreen = () => render(
    <QueryClientProvider client={createTestQueryClient()}>
        <StaffSuppliesScreen />
    </QueryClientProvider>,
);

beforeEach(() => {
    jest.clearAllMocks();
    resetSupplyOpsForTests();
    mockParams = undefined;
    mockConfirm.mockResolvedValue(true);
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
    (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
    (SecureStore.deleteItemAsync as jest.Mock).mockResolvedValue(undefined);
    from.mockImplementation((table: string) => {
        if (table === 'staff') return staffCardsQuery([staffCard({ id: 'staff-1', biz_id: 'biz-1', business: { id: 'biz-1', name: 'Low Fade', tz: 'Asia/Bishkek' } })]);
        throw new Error(`unexpected table ${table}`);
    });
});

test('shows the planned date, the count and the list as the card named by X-Kezek-Staff-Id; one branch = no picker', async () => {
    const items = [
        supplyItem({ id: 'a', name: 'Перчатки', qty: '2 коробки', requestersCount: 2 }),
        supplyItem({ id: 'b', name: 'Фольга', urgency: 'out' }),
    ];
    mockApi((endpoint) => (endpoint === BASE ? ok(boardResponse({ items })) : ok({})));
    renderScreen();

    expect(await screen.findByText('Перчатки', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('Закупка: Пт, 18 дек.')).toBeTruthy();
    expect(screen.getByText('2 пункта')).toBeTruthy();
    expect(screen.getByText('2 коробки · просили 2 человека')).toBeTruthy();
    expect(screen.getAllByText('Закончилось').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('supplies-branches')).toBeNull();
    expect(api).toHaveBeenCalledWith(BASE, expect.objectContaining({ headers: { 'x-kezek-staff-id': 'staff-1' } }));
});

test('a master of two branches picks the branch; the list of the other branch is read', async () => {
    const branches = [{ id: 'branch-1', name: 'Центр', isActive: true }, { id: 'branch-2', name: 'Юг', isActive: true }];
    mockApi((endpoint) => {
        if (endpoint === BASE) return ok(boardResponse({ items: [supplyItem({ name: 'Перчатки' })] }, branches, 'branch-1'));
        if (endpoint === `${BASE}?branchId=branch-2`) return ok(boardResponse({ items: [supplyItem({ id: 'z', name: 'Шампунь' })] }, branches, 'branch-2'));
        return ok({});
    });
    renderScreen();

    fireEvent.press(await screen.findByText('Юг', {}, { timeout: 5000 }));
    expect(await screen.findByText('Шампунь', {}, { timeout: 5000 })).toBeTruthy();
});

test('adding sends name, urgency, quantity and note to the branch', async () => {
    mockApi((endpoint) => {
        if (endpoint === BASE) return ok(boardResponse());
        if (endpoint === `${BASE}/items`) return ok({ item: supplyItem({ id: 'new', name: 'Гель', isOwn: true }) });
        return ok({ names: [] });
    });
    renderScreen();

    expect(await screen.findByText('Список пуст', {}, { timeout: 5000 })).toBeTruthy();
    fireEvent.press(screen.getByTestId('supplies-add'));
    fireEvent.changeText(screen.getByTestId('supply-form-name'), '  Гель ');
    fireEvent.press(screen.getByText('Заканчивается'));
    fireEvent.changeText(screen.getByTestId('supply-form-qty'), '3 шт');
    fireEvent.press(screen.getByTestId('supply-form-submit'));

    await waitFor(() => expect(calls('POST', '/items')).toHaveLength(1));
    expect(bodyOf('POST', '/items')).toEqual({ branchId: 'branch-1', name: 'Гель', qty: '3 шт', note: null, urgency: 'low' });
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Добавлено: Гель', 'success'));
});

test('409 supply_duplicate offers «Тоже нужно» and adds the master to the requesters', async () => {
    const existing = supplyItem({ id: 'dup', name: 'Перчатки', isOwn: false });
    mockApi((endpoint) => {
        if (endpoint === BASE) return ok(boardResponse({ items: [existing] }));
        if (endpoint === `${BASE}/items`) return httpError(409, 'supply_duplicate', { item: existing });
        if (endpoint === `${BASE}/items/dup/also`) return ok({ item: { ...existing, requestersCount: 2 } });
        return ok({ names: [] });
    });
    renderScreen();

    await screen.findByText('Перчатки', {}, { timeout: 5000 });
    fireEvent.press(screen.getByTestId('supplies-add'));
    fireEvent.changeText(screen.getByTestId('supply-form-name'), 'перчатки');
    fireEvent.press(screen.getByText('Закончилось'));
    fireEvent.press(screen.getByTestId('supply-form-submit'));

    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: '«Перчатки» уже в списке', confirmLabel: 'Тоже нужно' })));
    await waitFor(() => expect(calls('POST', '/items/dup/also')).toHaveLength(1));
    expect(bodyOf('POST', '/items/dup/also')).toEqual({ urgency: 'out' });
    expect(mockShowToast).toHaveBeenCalledWith('Отметили, что вам тоже нужно: Перчатки', 'success');
});

test('a duplicate of one\'s own item (a retried add) counts as added, without «Тоже нужно»', async () => {
    const mine = supplyItem({ id: 'mine', name: 'Гель', isOwn: true });
    mockApi((endpoint) => {
        if (endpoint === BASE) return ok(boardResponse({ items: [mine] }));
        if (endpoint === `${BASE}/items`) return httpError(409, 'supply_duplicate', { item: mine });
        return ok({ names: [] });
    });
    renderScreen();

    await screen.findByText('Гель', {}, { timeout: 5000 });
    fireEvent.press(screen.getByTestId('supplies-add'));
    fireEvent.changeText(screen.getByTestId('supply-form-name'), 'Гель');
    fireEvent.press(screen.getByTestId('supply-form-submit'));

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('«Гель» уже в списке', 'info'));
    expect(mockConfirm).not.toHaveBeenCalled();
    expect(calls('POST', '/items/mine/also')).toHaveLength(0);
});

test('own pending item: remove is shown at once, sent with a client op id, and «Отменить» restores it', async () => {
    const mine = supplyItem({ id: 'mine', name: 'Гель', isOwn: true });
    mockApi((endpoint, options) => {
        if (endpoint === BASE) return ok(boardResponse({ items: [mine, supplyItem({ id: 'other', name: 'Фольга' })] }));
        if (endpoint === `${BASE}/items/mine/status`) {
            const { status } = JSON.parse(String(options?.body));
            return ok({ item: { ...mine, status }, replayed: false });
        }
        return ok({});
    });
    renderScreen();

    await screen.findByText('Гель', {}, { timeout: 5000 });
    // Someone else's item has only «Тоже нужно»; one's own has edit and remove.
    fireEvent.press(screen.getByTestId('supply-item-mine-more'));
    expect(screen.getByTestId('supply-action-edit')).toBeTruthy();
    fireEvent.press(screen.getByTestId('supply-action-remove'));

    expect(await screen.findByText('Удалено: Гель')).toBeTruthy();
    await waitFor(() => expect(calls('POST', '/items/mine/status')).toHaveLength(1));
    const removal = bodyOf('POST', '/items/mine/status');
    expect(removal.status).toBe('removed');
    expect(removal.clientOpId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText('Удалённые')).toBeTruthy();

    fireEvent.press(screen.getByTestId('supplies-undo'));
    await waitFor(() => expect(calls('POST', '/items/mine/status')).toHaveLength(2));
    const restore = bodyOf('POST', '/items/mine/status', 1);
    expect(restore.status).toBe('pending');
    expect(restore.clientOpId).not.toBe(removal.clientOpId);
});

test('someone else\'s pending item offers only «Тоже нужно»', async () => {
    mockApi((endpoint) => {
        if (endpoint === BASE) return ok(boardResponse({ items: [supplyItem({ id: 'other', name: 'Фольга' })] }));
        if (endpoint === `${BASE}/items/other/also`) return ok({ item: supplyItem({ id: 'other', requestersCount: 2 }) });
        return ok({});
    });
    renderScreen();

    fireEvent.press(await screen.findByTestId('supply-item-other-more', {}, { timeout: 5000 }));
    expect(screen.queryByTestId('supply-action-remove')).toBeNull();
    fireEvent.press(screen.getByTestId('supply-action-also'));
    await waitFor(() => expect(calls('POST', '/items/other/also')).toHaveLength(1));
});

test('adding turned off: the list is read-only, no add and no actions', async () => {
    mockApi((endpoint) => (endpoint === BASE
        ? ok(boardResponse({ canAdd: false, settings: { staffCanAdd: false, notifyOut: true, notifyReminders: true }, items: [supplyItem({ id: 'mine', isOwn: true })] }))
        : ok({})));
    renderScreen();

    expect(await screen.findByText('Добавлять в список сейчас может только руководитель.', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByTestId('supplies-add')).toBeNull();
    expect(screen.queryByTestId('supply-item-mine-more')).toBeNull();
});

test('while the manager shops the master sees «Идёт закупка» and can still add', async () => {
    mockApi((endpoint) => (endpoint === BASE
        ? ok(boardResponse({ round: supplyRound({ status: 'shopping' }), items: [supplyItem({ addedWhileShopping: true })] }))
        : ok({})));
    renderScreen();

    expect(await screen.findByText('Идёт закупка', {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('Добавлено сейчас')).toBeTruthy();
    expect(screen.getByTestId('supplies-add')).toBeTruthy();
});

test('a server without the feature (503 service_unavailable) gets a calm state; supply_busy is an error with retry', async () => {
    mockApi(() => httpError(503, 'service_unavailable'));
    const first = renderScreen();
    expect(await screen.findByTestId('staff-supplies-unavailable', {}, { timeout: 5000 })).toBeTruthy();
    first.unmount();

    mockApi(() => httpError(503, 'supply_busy'));
    renderScreen();
    // A busy server is retried twice before the error shows.
    expect(await screen.findByText('Не удалось загрузить список закупок', {}, { timeout: 10000 })).toBeTruthy();
}, 20000);
