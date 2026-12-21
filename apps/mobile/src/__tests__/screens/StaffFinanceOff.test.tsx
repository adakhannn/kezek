import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';

import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import StaffScreen from '../../screens/StaffScreen';
import { saveOfflineQueue } from '../../screens/shiftQuick/offlineStorage';
import { canMarkOwnVisit } from '../../screens/staff/ownVisit';
import type { UpcomingBooking } from '../../screens/staff/types';
import { staffCard, staffCardsQuery } from '../staffCards';
import { createTestQueryClient } from '../testQueryClient';

/** The master's Work tab while the owner keeps «Финансы» off (docs/BUSINESS_SECTIONS.md). */
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
const mockConfirm = jest.fn();
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
const mockToast = jest.fn();
jest.mock('../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
jest.setTimeout(30000);

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const storage = new Map<string, string>();
const visit = (id: string, startAt: string) => ({ id, status: 'confirmed', start_at: startAt, end_at: startAt, client_name: 'Айпери', client_phone: null, service: { name_ru: 'Стрижка' } });
let finance: 'on' | 'off';

beforeEach(() => {
    jest.clearAllMocks();
    storage.clear();
    finance = 'off';
    mockConfirm.mockResolvedValue(true);
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => storage.get(key) ?? null);
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => { storage.set(key, value); });
    (supabase.from as jest.Mock).mockImplementation((table: string) => {
        if (table === 'staff') return staffCardsQuery([staffCard({ id: 'staff-1', biz_id: 'biz-1', full_name: 'Азамат' })]);
        const builder: Record<string, jest.Mock> = {};
        for (const method of ['select', 'eq', 'neq', 'gte', 'lt', 'order']) builder[method] = jest.fn(() => builder);
        builder.range = jest.fn(async () => ({ data: [visit('before', '2025-12-31T15:00:00Z'), visit('past', '2026-01-01T03:00:00Z'), visit('future', '2099-01-01T03:00:00Z')], error: null }));
        return builder;
    });
    api.mockImplementation((async (path: string) => (path.startsWith('/api/me/business-sections')
        ? { ok: true, biz_id: 'biz-1', can_edit: false, sections: { finance }, finance_off_since: finance === 'off' ? '2025-12-31T18:00:00.000Z' : null } : { ok: true, data: [] })) as typeof apiRequest);
});

const open = () => render(<QueryClientProvider client={createTestQueryClient()}><StaffScreen /></QueryClientProvider>);
const marks = () => api.mock.calls.filter(([path]) => String(path).includes('mark-own-visit'));

it('no shift; «Пришёл» only on a visit that has begun, sent after the question with the business named', async () => {
    open();
    fireEvent.press(await screen.findByTestId('own-visit-mark-past', {}, { timeout: 10000 }));
    await waitFor(() => expect(marks()).toHaveLength(1));
    expect(mockConfirm.mock.calls[0][0]).toMatchObject({ title: 'Клиент пришёл?', confirmLabel: 'Пришёл' });
    expect(marks()[0][0]).toBe('/api/bookings/past/mark-own-visit');
    expect(JSON.stringify(marks()[0][1]?.headers)).toContain('biz-1');
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith('Визит отмечен', 'success'));
    expect(screen.queryByTestId('own-visit-mark-future')).toBeNull();
    expect(screen.queryByTestId('own-visit-mark-before')).toBeNull();
    expect(screen.queryByText('Моя смена')).toBeNull();
    expect(screen.getByText(/смена не нужна\. Отмечайте здесь визиты с 1 янв.*Более ранние отметит руководитель\.$/)).toBeTruthy();
});

it('steps back: nothing is sent', async () => {
    mockConfirm.mockResolvedValue(false);
    open();
    fireEvent.press(await screen.findByTestId('own-visit-mark-past', {}, { timeout: 10000 }));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalled());
    expect(marks()).toEqual([]);
});

it('rows of a shift that were not sent are named, not dropped', async () => {
    await saveOfflineQueue({ userId: 'user-1', staffId: 'staff-1', bizId: 'biz-1' }, [{ type: 'addItem', owner: { userId: 'user-1', staffId: 'staff-1' }, timestamp: 't', state: 'pending',
        data: { expectedShiftId: 'shift-1', expectedRevision: 1, items: [] } } as never]);
    open();
    expect(await screen.findByText(/Они останутся на этом телефоне для справки\. Отправить их позже обычно нельзя\./, {}, { timeout: 10000 })).toBeTruthy();
});

it('finance on: the shift is there and no «Пришёл»', async () => {
    finance = 'on';
    open();
    expect(await screen.findByText('Стрижка', {}, { timeout: 10000 }).catch(() => screen.findAllByText('Стрижка'))).toBeTruthy();
    expect(screen.getByText('Моя смена')).toBeTruthy();
    expect(screen.queryByTestId('own-visit-mark-past')).toBeNull();
});

it('only an unfinished visit that has begun, since the day of the switch, can be marked', () => {
    const at = Date.parse('2026-12-16T10:00:00Z');
    const since = '2026-12-16T08:00:00Z';
    const of = (status: string, start_at: string) => canMarkOwnVisit({ status, start_at } as UpcomingBooking, since, at);
    expect(of('confirmed', since)).toBe(true);
    expect(of('confirmed', '2026-12-16T07:59:00Z')).toBe(false);
    // An older server does not say the day: no button rather than a refusal.
    expect(canMarkOwnVisit({ status: 'confirmed', start_at: since } as UpcomingBooking, null, at)).toBe(false);
    expect(of('confirmed', '2026-12-16T10:00:00Z')).toBe(true);
    expect(of('hold', '2026-12-16T09:00:00Z')).toBe(true);
    expect(of('confirmed', '2026-12-16T10:01:00Z')).toBe(false);
    for (const status of ['paid', 'no_show', 'cancelled']) expect(of(status, '2026-12-16T09:00:00Z')).toBe(false);
});
