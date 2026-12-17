import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import BranchClosuresSection from '../../screens/manage/catalog/BranchClosuresSection';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../screens/manage/currentBusiness', () => ({ ensureCurrentBusiness: jest.fn(async () => undefined), refreshCurrentBusiness: jest.fn(async () => undefined) }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));
const mockConfirm = jest.fn();
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
// The native calendar is not what is tested: a press picks the dates.
jest.mock('../../components/ui/DateTimeFields', () => {
    const { Pressable } = jest.requireActual('react-native');
    return { DateRangeField: ({ onChange }: { onChange: (value: object) => void }) => <Pressable testID="pick" onPress={() => onChange({ from: '2099-01-10', to: '2099-01-12' })} /> };
});
jest.setTimeout(20_000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const branches = [{ id: 'b1', name: 'Центр' }, { id: 'b2', name: 'Юг' }];
const booking = { id: 'k1', start_at: '2099-01-10T05:00:00Z', end_at: null, timezone: 'Asia/Bishkek', client_name: 'Айгуль', staff_name: 'Азиз', services: [] };
let items: object[] = [];
let write: (body: Record<string, unknown>, method: string) => unknown = () => ({ ok: true, data: {} });
const sent: unknown[] = [];

beforeEach(() => {
    jest.clearAllMocks();
    items = []; sent.length = 0;
    mockConfirm.mockResolvedValue(true);
    api.mockImplementation(async (_endpoint: string, init?: RequestInit) => {
        if (!init?.method) return { ok: true, data: { available: true, today: '2099-01-05', items } };
        const body = JSON.parse(String(init.body));
        sent.push([init.method, body]);
        return write(body, init.method);
    });
});
const show = () => render(<QueryClientProvider client={createTestQueryClient()}><BranchClosuresSection bizId="biz-1" branches={branches} timezone="Asia/Bishkek" /></QueryClientProvider>);

test('closes all branches after a question; bookings offer the second way', async () => {
    write = (body) => {
        if (body.closeWithBookings) return { ok: true, data: { ids: ['c'], openBookings: 1 } };
        throw Object.assign(new Error('x'), { status: 409, details: { ok: false, error: 'conflict', message: 'На эти даты есть записи клиентов.', details: [booking], total: 1 } });
    };
    show();
    fireEvent.press(await screen.findByTestId('pick'));
    fireEvent.press(screen.getByTestId('branch-closures-next'));
    expect(await screen.findByText(/Айгуль/)).toBeTruthy();
    expect(mockConfirm.mock.calls[0][0].message).toContain('Все филиалы: закрыто 10 янв. 2099 – 12 янв. 2099.');
    expect(screen.getByText(/мы не пришлём им/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('schedule-close-later'));
    expect(await screen.findByText(/Осталось решить по записям: 1/)).toBeTruthy();
    const base = { branchIds: 'all', from: '2099-01-10', to: '2099-01-12', note: null };
    expect(sent).toEqual([['POST', base], ['POST', { ...base, closeWithBookings: true }]]);
});

test('a declined question closes nothing', async () => {
    mockConfirm.mockResolvedValue(false);
    show();
    fireEvent.press(await screen.findByTestId('pick'));
    fireEvent.press(screen.getByTestId('branch-closures-next'));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
    expect(sent).toEqual([]);
});

test('opens the same dates of both branches together', async () => {
    write = () => ({ ok: true, data: { opened: 2 } });
    items = ['b1', 'b2'].map((branchId, index) => ({ id: `c${index}`, branchId, branchName: branchId, from: '2099-01-04', to: '2099-01-07', note: 'Праздник' }));
    show();
    expect(await screen.findByText('Сейчас закрыто')).toBeTruthy();
    expect(screen.getByText('Праздник')).toBeTruthy();
    fireEvent.press(screen.getByTestId('branch-closure-open-c0'));
    expect(await screen.findByText(/Открыто: 5 янв. 2099 – 7 янв. 2099/)).toBeTruthy();
    expect(sent).toEqual([['PATCH', { ids: ['c0', 'c1'] }]]);
});

test('an older server offers nothing', async () => {
    api.mockRejectedValue(Object.assign(new Error('x'), { status: 503, details: {} }));
    show();
    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(screen.queryByTestId('branch-closures')).toBeNull();
});
