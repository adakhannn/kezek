import React from 'react';
import { act, renderHook, waitFor, render, screen, fireEvent } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { ApiError } from '@shared-client/api';

import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { useShiftQuickScreenData } from '../../screens/shiftQuick/useShiftQuickScreenData';
import { captureShiftLedger } from '../../screens/shiftQuick/commandProtocol';
import { getOfflineQueue, saveOfflineQueue, shiftQueueKey } from '../../screens/shiftQuick/offlineStorage';
import type { ShiftOfflineOperation } from '../../screens/shiftQuick/offlineStorage';
import type { FinanceData, ShiftItem, ShiftLedgerSnapshot } from '../../screens/shiftQuick/types';
import ShiftQuickScreen from '../../screens/ShiftQuickScreen';
import { staffCard, staffCardsQuery } from '../staffCards';
import { createTestQueryClient } from '../testQueryClient';

const mockConfirm = jest.fn().mockResolvedValue(true);
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

// The shift screen loads several queries (finance, the live queue) before the editor shows; slow CI runners
// need more than the default five seconds per test.
jest.setTimeout(30000);

const owner = { userId: 'user-1', staffId: 'staff-1' };
// The queue is kept per person, business and staff card (audit M6).
const queueOwner = { ...owner, bizId: 'biz-1' };
const item: ShiftItem = { clientName: 'Draft client', serviceName: 'Haircut', serviceAmount: 500, consumablesAmount: 50, bookingId: null };
/** The day of the salon in Bishkek. */
const TODAY = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const finance = (revision = 3, items: ShiftItem[] = []): FinanceData => ({
    today: { exists: true, status: 'open', items, shift: { id: 'shift-1', ledger_revision: revision,
        shift_date: TODAY, status: 'open', opened_at: `${TODAY}T02:00:00Z`,
        total_amount: 0, consumables_amount: 0, master_share: 0, salon_share: 0,
        hours_worked: null, hourly_rate: null, guaranteed_amount: 0 } },
    staffPercentMaster: 60, staffPercentSalon: 40, hourlyRate: null, currentHoursWorked: null,
    currentGuaranteedAmount: null, isDayOff: false,
});
const conflict = () => Object.assign(new Error('Conflict'), { status: 409 });
const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};
const response = (payload: ShiftLedgerSnapshot) => ({ ok: true, data: { shiftId: payload.expectedShiftId,
    revision: payload.expectedRevision + 1, items: payload.items.map((entry, index) => ({ ...entry, id: entry.id ?? entry.clientId ?? `canonical-${index}` })) } });

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const storage = new Map<string, string>();
let server: FinanceData;
const payloads = () => api.mock.calls.filter(([path]) => path === '/api/staff/shift/items')
    .map(([, options]) => JSON.parse(String(options?.body)) as ShiftLedgerSnapshot);
const createWrapper = () => {
    const client = createTestQueryClient();
    return { client, wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> };
};
const mountHook = async () => {
    const { wrapper, client } = createWrapper();
    const hook = renderHook(() => useShiftQuickScreenData(), { wrapper });
    await waitFor(() => expect(hook.result.current.financeData?.today.shift?.ledger_revision).toBe(3));
    await act(async () => {});
    return { ...hook, client };
};

beforeEach(() => {
    storage.clear();
    server = finance();
    mockConfirm.mockReset().mockResolvedValue(true);
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => storage.get(key) ?? null);
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => { storage.set(key, value); });
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => { storage.delete(key); });
    (supabase.from as jest.Mock).mockReturnValue(staffCardsQuery([staffCard({ id: 'staff-1', full_name: 'Test' })]));
    api.mockReset().mockImplementation(async (path, options) => {
        if (path === '/api/staff/finance') return { ok: true, data: server };
        return response(JSON.parse(String(options?.body)));
    });
});

test('success adopts canonical IDs and revision before the next save', async () => {
    const { result } = await mountHook();
    await act(async () => { await result.current.addClientMutation.mutateAsync({ base: captureShiftLedger(result.current.financeData), item }); });
    expect(result.current.financeData?.today.shift?.ledger_revision).toBe(4);
    expect(result.current.financeData?.today.items[0].id).toBe('canonical-0');
    await act(async () => { await result.current.addClientMutation.mutateAsync({ base: captureShiftLedger(result.current.financeData), item: { ...item, clientName: 'Second' } }); });
    expect(payloads()[1]).toMatchObject({ expectedShiftId: 'shift-1', expectedRevision: 4,
        items: [expect.objectContaining({ id: 'canonical-0' }), expect.objectContaining({ clientName: 'Second' })] });
    expect(result.current.financeData?.today.shift?.ledger_revision).toBe(5);
});

test('save and close cannot dispatch concurrently, including synchronous calls', async () => {
    const pending = deferred<unknown>();
    const { result } = await mountHook();
    api.mockImplementation(async path => path === '/api/staff/finance' ? { ok: true, data: server } : pending.promise);
    const base = captureShiftLedger(result.current.financeData);
    let saving!: Promise<unknown>;
    await act(async () => { saving = result.current.addClientMutation.mutateAsync({ base, item }); });
    await act(async () => {
        await expect(result.current.closeShiftMutation.mutateAsync(base)).rejects.toThrow('Дождитесь');
    });
    expect(api.mock.calls.filter(([path]) => path === '/api/staff/shift/close')).toHaveLength(0);
    await act(async () => { pending.resolve(response({ ...base, items: [item] })); await saving; });
});

test('late save acknowledgement cannot replace an already observed newer ledger', async () => {
    const pending = deferred<unknown>();
    const { result, client } = await mountHook();
    api.mockImplementation(async path => path === '/api/staff/finance' ? { ok: true, data: server } : pending.promise);
    const base = captureShiftLedger(result.current.financeData);
    let saving!: Promise<unknown>;
    await act(async () => { saving = result.current.addClientMutation.mutateAsync({ base, item }); });
    await act(async () => { client.setQueryData(['staff-finance', 'user-1', 'staff-1'], finance(7, [{ ...item, id: 'remote', clientName: 'Latest' }])); });
    await act(async () => { pending.resolve(response({ ...base, items: [item] })); await saving; });
    expect(result.current.financeData?.today.shift?.ledger_revision).toBe(7);
    expect(result.current.financeData?.today.items[0].clientName).toBe('Latest');
});

test('review-required operation remains paused after the screen remounts', async () => {
    const operation: ShiftOfflineOperation = { type: 'addItem', owner, timestamp: 'retained', state: 'review',
        data: { expectedShiftId: 'shift-1', expectedRevision: 2, items: [item] }, edit: { item } };
    await saveOfflineQueue(queueOwner, [operation]);
    const first = await mountHook();
    await waitFor(() => expect(first.result.current.reviewOperation).toBeDefined());
    first.unmount();
    const second = await mountHook();
    await waitFor(() => expect(second.result.current.reviewOperation).toBeDefined());
    await act(async () => { await second.result.current.onRefresh(); });
    expect(payloads()).toHaveLength(0);
    expect(await getOfflineQueue(queueOwner)).toEqual([operation]);
});

test('queue storage read failure blocks a write instead of assuming no pending command', async () => {
    const { result } = await mountHook();
    storage.set(shiftQueueKey(queueOwner), '{broken');
    await act(async () => {
        await expect(result.current.addClientMutation.mutateAsync({ base: captureShiftLedger(result.current.financeData), item })).rejects.toThrow();
    });
    expect(payloads()).toHaveLength(0);
    expect(storage.get(shiftQueueKey(queueOwner))).toBe('{broken');
    expect(result.current.queueError).toBeTruthy();
});

test('unknown outcome retries the exact original command, then 409 freezes it across refreshes', async () => {
    const { result } = await mountHook();
    const base = captureShiftLedger(result.current.financeData);
    api.mockImplementation(async path => {
        if (path === '/api/staff/finance') return { ok: true, data: server };
        throw new Error('Network request failed');
    });
    await act(async () => { expect(await result.current.addClientMutation.mutateAsync({ base, item })).toEqual({ queued: true }); });
    const original = (await getOfflineQueue(queueOwner))[0];
    expect(original).toMatchObject({ owner, state: 'pending', data: { expectedRevision: 3 } });
    server = finance(8, [{ ...item, id: 'other-device' }]);
    api.mockImplementation(async path => {
        if (path === '/api/staff/finance') return { ok: true, data: server };
        throw conflict();
    });
    await act(async () => { await result.current.onRefresh(); });
    expect(payloads()).toHaveLength(2);
    expect(payloads()[1]).toEqual(payloads()[0]);
    expect((await getOfflineQueue(queueOwner))[0]).toMatchObject({ state: 'review', data: original.data });
    await act(async () => { await result.current.onRefresh(); await result.current.onRefresh(); });
    expect(payloads()).toHaveLength(2);
    expect(result.current.financeData?.today.shift?.ledger_revision).toBe(8);
    expect((await getOfflineQueue(queueOwner))[0].data).toEqual(original.data);
});

test('409 keeps the immutable draft and rejects another unrelated write', async () => {
    const { result } = await mountHook();
    const base = captureShiftLedger(result.current.financeData);
    api.mockRejectedValue(conflict());
    await act(async () => { await expect(result.current.addClientMutation.mutateAsync({ base, item })).rejects.toThrow('Ваши изменения сохранены на телефоне'); });
    const queue = await getOfflineQueue(queueOwner);
    expect(queue[0]).toMatchObject({ state: 'review', edit: { item }, data: { expectedShiftId: 'shift-1', expectedRevision: 3 } });
    await act(async () => { await expect(result.current.closeShiftMutation.mutateAsync(base)).rejects.toThrow('Сначала разберитесь'); });
    expect(payloads()).toHaveLength(1);
});

test.each([
    ['legacy missing version', { type: 'addItem', data: { items: [item] }, timestamp: 'legacy' }],
    ['other account', { type: 'addItem', data: { expectedShiftId: 'shift-1', expectedRevision: 3, items: [item] }, owner: { userId: 'other', staffId: 'staff-1' }, timestamp: 'foreign' }],
    ['legacy open', { type: 'open', data: {}, owner, timestamp: 'old-open' }],
] as const)('%s is retained for review and never automatically sent', async (_label, operation) => {
    await saveOfflineQueue(queueOwner, [operation as ShiftOfflineOperation]);
    const { result } = await mountHook();
    await waitFor(() => expect(result.current.reviewOperation).toBeDefined());
    expect(api.mock.calls.every(([path]) => path === '/api/staff/finance')).toBe(true);
    expect((await getOfflineQueue(queueOwner))[0].data).toEqual(operation.data);
    expect(result.current.canRestoreDraft).toBe(false);
});

test('the owner switched «Финансы» off: the rows stay on the phone, with the reason, and are not sent again by themselves', async () => {
    const { result } = await mountHook();
    const base = captureShiftLedger(result.current.financeData);
    api.mockRejectedValue(new ApiError('off', 409, { error: 'section_off', details: { section: 'finance' } }));
    await act(async () => {
        await expect(result.current.addClientMutation.mutateAsync({ base, item })).rejects.toThrow('Они останутся на этом телефоне для справки. Отправить их позже обычно нельзя.');
    });
    const sent = payloads().length;
    const [operation] = await getOfflineQueue(queueOwner);
    expect(operation).toMatchObject({ type: 'addItem', state: 'review', edit: { item } });
    expect(operation.reason).toContain('Раздел «Финансы» выключен, поэтому эти данные смены не отправлены.');
    await act(async () => { await result.current.onRefresh(); });
    expect(payloads()).toHaveLength(sent);
});

test('malformed success is an uncertain outcome, not a successful save or an automatic retry', async () => {
    const { result } = await mountHook();
    const base = captureShiftLedger(result.current.financeData);
    api.mockImplementation(async path => path === '/api/staff/finance' ? { ok: true, data: server } : { ok: true });
    await act(async () => { await expect(result.current.addClientMutation.mutateAsync({ base, item })).rejects.toThrow('Ваши изменения сохранены на телефоне'); });
    await act(async () => { await result.current.onRefresh(); });
    expect(payloads()).toHaveLength(1);
    expect((await getOfflineQueue(queueOwner))[0].state).toBe('review');
    expect(result.current.financeData?.today.shift?.ledger_revision).toBe(3);
});

test('successful Close consumes its envelope and preserves the captured revision', async () => {
    const { result } = await mountHook();
    const base = captureShiftLedger(result.current.financeData);
    api.mockResolvedValue({ ok: true, data: { shift: { ...server.today.shift, status: 'closed', ledger_revision: 4 } } });
    await act(async () => { await result.current.closeShiftMutation.mutateAsync(base); });
    expect(result.current.financeData?.today.shift).toMatchObject({ status: 'closed', ledger_revision: 4 });
    const call = api.mock.calls.find(([path]) => path === '/api/staff/shift/close');
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ expectedShiftId: 'shift-1', expectedRevision: 3, totalAmount: 0, consumablesAmount: 0 });
});

test('wire commands exclude read-only note and createdAt returned by the server', async () => {
    server = finance(3, [{ ...item, id: 'manual', note: 'Read-only note', createdAt: '2026-11-10T08:00:00Z' }]);
    const { result } = await mountHook();
    await act(async () => { await result.current.addClientMutation.mutateAsync({ base: captureShiftLedger(result.current.financeData), item }); });
    expect(payloads()[0].items[0]).not.toHaveProperty('note');
    expect(payloads()[0].items[0]).not.toHaveProperty('createdAt');
});

test('editor retains its opening revision even when background data changes', async () => {
    const { client, wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    // The screen loads several queries first; on a slow CI runner one second is not enough.
    fireEvent.press(await screen.findByText('Добавить клиента', {}, { timeout: 15000 }));
    fireEvent.changeText(await screen.findByPlaceholderText('Имя клиента'), 'Typed draft');
    await act(async () => { client.setQueryData(['staff-finance', 'user-1', 'staff-1'], finance(7)); });
    fireEvent.press(screen.getByText('Сохранить'));
    await waitFor(() => expect(payloads()).toHaveLength(1));
    expect(payloads()[0].expectedRevision).toBe(3);
});

test('Close confirmation retains its initial version while the dialog is open', async () => {
    const answer = deferred<boolean>();
    mockConfirm.mockReturnValue(answer.promise);
    const { client, wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    fireEvent.press(await screen.findByText('Закрыть смену'));
    await act(async () => { client.setQueryData(['staff-finance', 'user-1', 'staff-1'], finance(9)); });
    api.mockResolvedValue({ ok: true, data: { shift: { ...server.today.shift, status: 'closed', ledger_revision: 4 } } });
    await act(async () => { answer.resolve(true); });
    await waitFor(() => expect(api.mock.calls.some(([path]) => path === '/api/staff/shift/close')).toBe(true));
    const call = api.mock.calls.find(([path]) => path === '/api/staff/shift/close');
    expect(JSON.parse(String(call?.[1]?.body)).expectedRevision).toBe(3);
});

test('closing the shift says who is still ahead: the places in the live queue end, the bookings by time stay', async () => {
    api.mockImplementation(async (path) => {
        if (path === '/api/staff/finance') return { ok: true, data: server };
        if (path === '/api/staff/queue') {
            const ahead = { waiting: 2, booked_ahead: 1, next_booking_at: `${TODAY}T09:30:00Z` };
            return { ok: true, data: { settings: { mode: 'staff' }, staff: [{ staff_id: 'staff-1', entries: [], ahead }] } };
        }
        return { ok: true, data: { shift: { ...server.today.shift, status: 'closed', ledger_revision: 4 } } };
    });
    mockConfirm.mockResolvedValue(false);
    const { wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    fireEvent.press(await screen.findByText('Закрыть смену', {}, { timeout: 15000 }));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
        message: 'Клиентов: 0 · Выручка 0 сом · Вам 0 сом. После закрытия добавить клиентов нельзя.\n\nНовые клиенты уже не смогут записаться к вам на сегодня.\n\n'
            + 'В очереди 2 человека: с закрытием смены их места отменятся.\n\nВпереди ещё 1 запись, ближайшая в 15:30: с закрытием смены она не отменится, клиент придёт.',
    })));
    expect(api).toHaveBeenCalledWith('/api/staff/queue', { headers: { 'x-kezek-staff-id': 'staff-1' }, timeoutMs: 6_000 });
    expect(api.mock.calls.some(([path]) => path === '/api/staff/shift/close')).toBe(false);
});

test('while the question is being put together the button is busy, so it is asked once; without an answer that is said', async () => {
    const answer = deferred<never>();
    api.mockImplementation(async (path) => {
        if (path === '/api/staff/finance') return { ok: true, data: server };
        if (path === '/api/staff/queue') return answer.promise;
        return { ok: true, data: {} };
    });
    mockConfirm.mockResolvedValue(false);
    const { wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    const close = await screen.findByRole('button', { name: 'Закрыть смену' }, { timeout: 15000 });
    fireEvent.press(close);
    await waitFor(() => expect(close.props.accessibilityState).toMatchObject({ disabled: true, busy: true }));
    fireEvent.press(close);
    expect(mockConfirm).not.toHaveBeenCalled();
    await act(async () => { answer.reject(new Error('offline')); });
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
        message: expect.stringContaining('на сегодня.\n\nНе удалось проверить, кто ещё ждёт и записан на сегодня. Посмотрите записи, прежде чем закрывать.'),
    }));
    expect(close.props.accessibilityState).toMatchObject({ disabled: false });
});

test('a shift of an earlier day says nothing about today', async () => {
    const open = finance();
    server = { ...open, today: { ...open.today, shift: { ...open.today.shift!, shift_date: '2026-11-10' } } };
    mockConfirm.mockResolvedValue(false);
    const { wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    fireEvent.press(await screen.findByText('Закрыть смену', {}, { timeout: 15000 }));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
        message: 'Клиентов: 0 · Выручка 0 сом · Вам 0 сом. После закрытия добавить клиентов нельзя.',
    })));
});

test('explicit review reloads fresh data and requires a new Save before replacing the old draft', async () => {
    api.mockImplementation(async path => {
        if (path === '/api/staff/finance') return { ok: true, data: server };
        throw conflict();
    });
    const { wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    fireEvent.press(await screen.findByText('Добавить клиента', {}, { timeout: 15000 }));
    fireEvent.changeText(await screen.findByPlaceholderText('Имя клиента'), 'Kept draft');
    fireEvent.press(screen.getByText('Сохранить'));
    expect(await screen.findByText('Проверьте смену')).toBeTruthy();
    // The review card holds the client; the form does not repeat it.
    expect(screen.getByText(/Kept draft/)).toBeTruthy();
    expect(screen.queryByPlaceholderText('Имя клиента')).toBeNull();
    server = finance(8, [{ ...item, id: 'remote', clientName: 'Remote client' }]);
    fireEvent.press(screen.getByText('Обновить смену'));
    await screen.findByText('Remote client');
    expect(payloads()).toHaveLength(1);
    expect((await getOfflineQueue(queueOwner))[0]).toMatchObject({ data: { expectedRevision: 3 } });
    fireEvent.press(screen.getByText('Открыть мои изменения'));
    await waitFor(() => expect(screen.getByPlaceholderText('Имя клиента').props.value).toBe('Kept draft'));
    await act(async () => {});
    expect(payloads()).toHaveLength(1);
    api.mockImplementation(async (path, options) => path === '/api/staff/finance' ? { ok: true, data: server } : response(JSON.parse(String(options?.body))));
    fireEvent.press(screen.getByText('Сохранить'));
    await waitFor(() => expect(payloads()).toHaveLength(2));
    expect(payloads()[1]).toMatchObject({ expectedRevision: 8, items: [expect.objectContaining({ id: 'remote' }), expect.objectContaining({ clientName: 'Kept draft' })] });
    await waitFor(async () => expect(await getOfflineQueue(queueOwner)).toEqual([]));
});

test('explicit reconciliation recognizes a previously committed new draft by its client ID', async () => {
    const clientId = 'd502cd19-a551-46c4-aec3-6f49acfe0743';
    const draft = { ...item, clientId, clientName: 'Recovered draft' };
    const operation: ShiftOfflineOperation = { type: 'addItem', owner, timestamp: 'uncertain', state: 'review',
        data: { expectedShiftId: 'shift-1', expectedRevision: 2, items: [draft] }, edit: { item: draft } };
    await saveOfflineQueue(queueOwner, [operation]);
    server = finance(3, [{ ...draft, id: clientId }]);
    const { wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    fireEvent.press(await screen.findByText('Открыть мои изменения'));
    await screen.findByText('Сохранить изменения');
    await act(async () => {});
    expect(payloads()).toHaveLength(0);
    fireEvent.press(screen.getByText('Сохранить изменения'));
    await waitFor(() => expect(payloads()).toHaveLength(1));
    expect(payloads()[0].items).toHaveLength(1);
    expect(payloads()[0].items[0].id).toBe(clientId);
    expect(payloads()[0].expectedRevision).toBe(3);
    await waitFor(async () => expect(await getOfflineQueue(queueOwner)).toEqual([]));
});

test('invalid money text is retained in the editor and never converted to a zero write', async () => {
    const { wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    fireEvent.press(await screen.findByText('Добавить клиента', {}, { timeout: 15000 }));
    fireEvent.changeText(await screen.findByPlaceholderText('Имя клиента'), 'Draft');
    fireEvent.changeText(screen.getByLabelText('Цена за услугу, сом'), 'not a number');
    fireEvent.press(screen.getByText('Сохранить'));
    expect(screen.getAllByText('Введите суммы от 0 до 100 000 000.').length).toBeGreaterThan(0);
    expect(payloads()).toHaveLength(0);
    expect(screen.getByLabelText('Цена за услугу, сом').props.value).toBe('not a number');
});

test('explicit review cannot silently transfer yesterday\'s draft into a different shift', async () => {
    const operation: ShiftOfflineOperation = { type: 'addItem', owner, timestamp: 'old-day', state: 'review',
        data: { expectedShiftId: 'old-shift', expectedRevision: 2, items: [item] }, edit: { item } };
    await saveOfflineQueue(queueOwner, [operation]);
    const { wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    fireEvent.press(await screen.findByText('Открыть мои изменения'));
    await act(async () => {});
    expect(screen.queryByPlaceholderText('Имя клиента')).toBeNull();
    expect(payloads()).toHaveLength(0);
    expect(await getOfflineQueue(queueOwner)).toEqual([operation]);
});

test('a queued command is replayed as the staff card that created it (ARCH-02)', async () => {
    const operation: ShiftOfflineOperation = { type: 'addItem', owner, timestamp: 'queued', state: 'pending',
        data: { expectedShiftId: 'shift-1', expectedRevision: 3, items: [item] } };
    await saveOfflineQueue(queueOwner, [operation]);
    const { wrapper } = createWrapper();
    renderHook(() => useShiftQuickScreenData(), { wrapper });
    await waitFor(async () => expect(await getOfflineQueue(queueOwner)).toEqual([]));
    const replay = api.mock.calls.filter(([path]) => path === '/api/staff/shift/items');
    expect(replay).toHaveLength(1);
    expect(replay[0][1]?.headers).toEqual({ 'Content-Type': 'application/json', 'x-kezek-staff-id': owner.staffId });
    expect(api).toHaveBeenCalledWith('/api/staff/finance', { headers: { 'x-kezek-staff-id': owner.staffId } });
});

test('a queue another person left on this phone neither blocks nor loses anything (audit M6, M21)', async () => {
    const otherOwner = { userId: 'user-2', staffId: 'staff-9', bizId: 'biz-1' };
    const foreign: ShiftOfflineOperation = { type: 'addItem', owner: { userId: 'user-2', staffId: 'staff-9' }, timestamp: 'foreign', state: 'review',
        data: { expectedShiftId: 'shift-9', expectedRevision: 1, items: [item] }, edit: { item } };
    await saveOfflineQueue(otherOwner, [foreign]);
    const { result } = await mountHook();
    expect(result.current.pendingQueueCount).toBe(0);
    expect(result.current.reviewOperation).toBeUndefined();

    await act(async () => { await result.current.addClientMutation.mutateAsync({ base: captureShiftLedger(result.current.financeData), item }); });

    expect(payloads()).toHaveLength(1);
    expect(result.current.financeData?.today.shift?.ledger_revision).toBe(4);
    expect(await getOfflineQueue(otherOwner)).toEqual([foreign]);
});

test('a command queued by another business card is neither shown nor sent as the selected card (ARCH-02, M6)', async () => {
    (supabase.from as jest.Mock).mockReturnValue(staffCardsQuery([
        staffCard({ id: 'staff-1', biz_id: 'biz-1', created_at: '2026-01-01T08:00:00Z' }),
        staffCard({ id: 'staff-2', biz_id: 'biz-2', created_at: '2026-02-01T08:00:00Z' }),
    ]));
    storage.set('kezek_staff_selection_user-1', 'staff-2');
    const operation: ShiftOfflineOperation = { type: 'addItem', owner, timestamp: 'other-business', state: 'pending',
        data: { expectedShiftId: 'shift-1', expectedRevision: 3, items: [item] } };
    await saveOfflineQueue(queueOwner, [operation]);
    const { wrapper } = createWrapper();
    const { result } = renderHook(() => useShiftQuickScreenData(), { wrapper });
    await waitFor(() => expect(result.current.staffInfo?.id).toBe('staff-2'));
    await waitFor(() => expect(result.current.financeData).toBeDefined());
    expect(result.current.pendingQueueCount).toBe(0);
    expect(result.current.reviewOperation).toBeUndefined();
    expect(payloads()).toHaveLength(0);
    expect(api.mock.calls.every(([path, options]) => path === '/api/staff/finance'
        && JSON.stringify(options?.headers) === JSON.stringify({ 'x-kezek-staff-id': 'staff-2' }))).toBe(true);
    // The first card's queue stays as it was, for that card.
    expect(await getOfflineQueue(queueOwner)).toEqual([operation]);
});

describe('removing a client added by mistake (S4)', () => {
    const manual: ShiftItem = { id: 'manual-1', clientName: 'Wrong client', serviceName: 'Cut', serviceAmount: 300, consumablesAmount: 0, bookingId: null };
    const fromBooking: ShiftItem = { id: 'booked-1', clientName: 'Booked', serviceName: 'Beard', serviceAmount: 400, consumablesAmount: 0, bookingId: 'booking-1' };

    test('the ledger is saved without that row, at the captured revision', async () => {
        server = finance(3, [manual, fromBooking]);
        const { result } = await mountHook();
        const base = captureShiftLedger(result.current.financeData);
        await act(async () => { expect(await result.current.deleteClientMutation.mutateAsync({ base, itemId: 'manual-1' })).toEqual({ queued: false }); });
        expect(payloads()).toEqual([{ expectedShiftId: 'shift-1', expectedRevision: 3, items: [
            { id: 'booked-1', clientName: 'Booked', serviceName: 'Beard', serviceAmount: 400, consumablesAmount: 0, bookingId: 'booking-1' },
        ] }]);
        expect(result.current.financeData?.today.items.map(entry => entry.id)).toEqual(['booked-1']);
        expect(result.current.financeData?.today.shift?.ledger_revision).toBe(4);
    });

    test('a booking row and a row that is gone are refused before anything is sent', async () => {
        server = finance(3, [manual, fromBooking]);
        const { result } = await mountHook();
        const base = captureShiftLedger(result.current.financeData);
        await act(async () => {
            await expect(result.current.deleteClientMutation.mutateAsync({ base, itemId: 'booked-1' })).rejects.toThrow();
            await expect(result.current.deleteClientMutation.mutateAsync({ base, itemId: 'missing' })).rejects.toThrow();
        });
        expect(payloads()).toEqual([]);
    });

    test('offline the removal is queued as deleteItem and replayed with its original revision', async () => {
        server = finance(3, [manual]);
        const { result } = await mountHook();
        const base = captureShiftLedger(result.current.financeData);
        api.mockImplementation(async (path, options) => {
            if (path === '/api/staff/finance') return { ok: true, data: server };
            if (payloads().length === 1) throw new Error('Network request failed');
            return response(JSON.parse(String(options?.body)));
        });
        await act(async () => { expect(await result.current.deleteClientMutation.mutateAsync({ base, itemId: 'manual-1' })).toEqual({ queued: true }); });
        const [queued] = await getOfflineQueue(queueOwner);
        expect(queued).toMatchObject({ type: 'deleteItem', owner, state: 'pending', data: { expectedRevision: 3, items: [] } });
        expect(queued.edit).toBeUndefined();

        await act(async () => { await result.current.onRefresh(); });
        expect(payloads()).toHaveLength(2);
        expect(payloads()[1]).toEqual(payloads()[0]);
        expect(await getOfflineQueue(queueOwner)).toEqual([]);
    });

    test('a conflict freezes the removal for review; it cannot be restored as a draft, only discarded', async () => {
        server = finance(3, [manual]);
        const { result } = await mountHook();
        const base = captureShiftLedger(result.current.financeData);
        api.mockImplementation(async path => {
            if (path === '/api/staff/finance') return { ok: true, data: server };
            throw conflict();
        });
        await act(async () => { await expect(result.current.deleteClientMutation.mutateAsync({ base, itemId: 'manual-1' })).rejects.toThrow(); });
        await waitFor(() => expect(result.current.reviewOperation?.type).toBe('deleteItem'));
        expect(result.current.canRestoreDraft).toBe(false);
        await act(async () => { await result.current.discardReviewedQueue(); });
        expect(await getOfflineQueue(queueOwner)).toEqual([]);
    });

    test('the screen asks before removing and offers no removal for booking rows', async () => {
        server = finance(3, [manual, fromBooking]);
        render(<QueryClientProvider client={createTestQueryClient()}><ShiftQuickScreen /></QueryClientProvider>);
        expect(await screen.findByText('Wrong client')).toBeTruthy();
        expect(screen.getAllByText('Удалить')).toHaveLength(1);

        mockConfirm.mockResolvedValueOnce(false);
        fireEvent.press(screen.getByText('Удалить'));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Удалить клиента?', variant: 'danger' })));
        expect(payloads()).toEqual([]);

        fireEvent.press(screen.getByText('Удалить'));
        await waitFor(() => expect(payloads()).toHaveLength(1));
        expect(payloads()[0].items.map(entry => entry.id)).toEqual(['booked-1']);
    });
});

test('the close confirmation states the clients, the turnover and what the master earns', async () => {
    server = finance(3, [{ ...item, id: 'item-1' }]);
    mockConfirm.mockResolvedValue(false);
    const { wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    fireEvent.press(await screen.findByText('Закрыть смену', {}, { timeout: 15000 }));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
        message: 'Клиентов: 1 · Выручка 500 сом · Вам 300 сом. После закрытия добавить клиентов нельзя.\n\nНовые клиенты уже не смогут записаться к вам на сегодня.\n\nНе удалось проверить, кто ещё ждёт и записан на сегодня. Посмотрите записи, прежде чем закрывать.',
    })));
});

test('after closing, the master still sees the summary of the shift with the stored earnings', async () => {
    const open = finance(3, [{ ...item, id: 'item-1' }]);
    server = { ...open, today: { ...open.today, status: 'closed', shift: { ...open.today.shift!, status: 'closed',
        closed_at: '2026-11-10T13:40:00Z', total_amount: 500, consumables_amount: 50, master_share: 320, salon_share: 230 } } };
    const { wrapper } = createWrapper();
    render(<ShiftQuickScreen />, { wrapper });
    expect(await screen.findByText('Итоги смены', {}, { timeout: 15000 })).toBeTruthy();
    expect(screen.getByText('Смена закрыта в 19:40')).toBeTruthy();
    // The stored final share, not a share recomputed on the phone (300 by percent).
    expect(screen.getByText('Вы заработали 320 сом')).toBeTruthy();
    expect(screen.getByText('Выручка')).toBeTruthy();
    expect(screen.getByText('Рабочий день завершён. Итоги — ниже.')).toBeTruthy();
    expect(screen.queryByText('Закрыть смену')).toBeNull();
});

describe('the next client can be typed while the previous one is being saved (B-024)', () => {
    const openForm = async () => fireEvent.press(await screen.findByText('Добавить клиента', {}, { timeout: 15000 }));
    const typeName = async (name: string) => fireEvent.changeText(await screen.findByPlaceholderText('Имя клиента'), name);
    /** The first save waits for `first`; later ones are answered at once. */
    const holdFirstSave = () => {
        const first = deferred<unknown>();
        let saves = 0;
        api.mockImplementation(async (path, options) => {
            if (path === '/api/staff/finance') return { ok: true, data: server };
            if (path !== '/api/staff/shift/items') return { ok: true };
            saves += 1;
            return saves === 1 ? first.promise : response(JSON.parse(String(options?.body)));
        });
        return first;
    };

    test('the second client goes on top of the first one, with the revision the server answered', async () => {
        const first = holdFirstSave();
        const { wrapper } = createWrapper();
        render(<ShiftQuickScreen />, { wrapper });
        await openForm();
        await typeName('First');
        fireEvent.press(screen.getByText('Сохранить'));
        expect(await screen.findByTestId('shift-quick-draft-saving')).toBeTruthy();
        await waitFor(() => expect(payloads()).toHaveLength(1));

        await openForm();
        await typeName('Second');
        expect(screen.getByPlaceholderText('Имя клиента').props.editable).toBe(true);
        fireEvent(screen.getByPlaceholderText('Имя клиента'), 'submitEditing');
        expect(payloads()).toHaveLength(1);

        await act(async () => { first.resolve(response(payloads()[0])); });
        await waitFor(() => expect(screen.queryByTestId('shift-quick-draft-saving')).toBeNull());
        expect(screen.getByPlaceholderText('Имя клиента').props.value).toBe('Second');
        fireEvent.press(screen.getByText('Сохранить'));
        await waitFor(() => expect(payloads()).toHaveLength(2));
        expect(payloads()[1].expectedRevision).toBe(4);
        expect(payloads()[1].items.map(entry => entry.clientName)).toEqual(['First', 'Second']);
    });

    test('a refused client comes back into the form as typed; with the form taken it waits in the list', async () => {
        const first = holdFirstSave();
        const { wrapper } = createWrapper();
        render(<ShiftQuickScreen />, { wrapper });
        await openForm();
        await typeName('First');
        fireEvent.press(screen.getByText('Сохранить'));
        await waitFor(() => expect(payloads()).toHaveLength(1));
        await openForm();
        await typeName('Second');
        await act(async () => { first.reject(new ApiError('Bad amount', 400, { error: 'validation', message: 'Bad amount' })); });
        expect(await screen.findByTestId('shift-quick-draft-failed')).toBeTruthy();
        expect(screen.getByPlaceholderText('Имя клиента').props.value).toBe('Second');
        fireEvent.press(screen.getByText('Отмена'));
        fireEvent.press(screen.getByText('Исправить'));
        expect(screen.getByPlaceholderText('Имя клиента').props.value).toBe('First');
        fireEvent.press(screen.getByText('Сохранить'));
        await waitFor(() => expect(payloads()).toHaveLength(2));
        expect(payloads()[1].items[0].clientId).toBe(payloads()[0].items[0].clientId);
        expect(payloads()[1].expectedRevision).toBe(3);
    });

    test('a conflict leaves the client in the review card only', async () => {
        const { wrapper } = createWrapper();
        render(<ShiftQuickScreen />, { wrapper });
        await openForm();
        await typeName('First');
        api.mockImplementation(async path => {
            if (path === '/api/staff/finance') return { ok: true, data: server };
            throw conflict();
        });
        fireEvent.press(screen.getByText('Сохранить'));
        await waitFor(async () => expect((await getOfflineQueue(queueOwner))[0]?.state).toBe('review'));
        await waitFor(() => expect(screen.queryByTestId(/shift-quick-draft-/)).toBeNull());
        expect(screen.queryByPlaceholderText('Имя клиента')).toBeNull();
    });
});
