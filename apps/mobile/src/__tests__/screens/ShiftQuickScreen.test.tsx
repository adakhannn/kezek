import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';

import ShiftQuickScreen from '../../screens/ShiftQuickScreen';
import { readShiftPosition } from '../../lib/shiftPosition';
import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { getOfflineQueue, shiftQueueKey } from '../../screens/shiftQuick/offlineStorage';

// The queue is kept per person, business and staff card (audit M6).
const queueOwner = { userId: 'test-user-id', staffId: 'staff-1', bizId: 'biz-1' };
import type { StaffInfo } from '../../screens/staff/types';
import { staffCard, staffCardsQuery, supabaseQueryStub } from '../staffCards';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { id: 'test-user-id' },
    }),
}));

jest.mock('../../lib/api', () => ({
    apiRequest: jest.fn(),
}));

// The phone's position for opening a shift near the branch (20261208090000).
const POSITION = { lat: 40.5283, lon: 72.7985, accuracy: 20 };
jest.mock('../../lib/shiftPosition', () => ({
    ...jest.requireActual('../../lib/shiftPosition'),
    readShiftPosition: jest.fn(async () => POSITION),
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate }),
}));

const TEXT = {
    title: '\u041c\u043e\u044f \u0441\u043c\u0435\u043d\u0430',
    idleStatus: '\u0421\u043c\u0435\u043d\u0430 \u043d\u0435 \u043e\u0442\u043a\u0440\u044b\u0442\u0430',
    openShift: '\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u0441\u043c\u0435\u043d\u0443',
    activeStatus: '\u0421\u043c\u0435\u043d\u0430 \u0430\u043a\u0442\u0438\u0432\u043d\u0430',
    addClient: '\u0414\u043e\u0431\u0430\u0432\u0438\u0442\u044c \u043a\u043b\u0438\u0435\u043d\u0442\u0430',
    clientName: '\u0418\u043c\u044f \u043a\u043b\u0438\u0435\u043d\u0442\u0430',
    service: '\u041d\u0430\u043f\u0440\u0438\u043c\u0435\u0440, \u0441\u0442\u0440\u0438\u0436\u043a\u0430',
    amount: '\u0426\u0435\u043d\u0430 \u0437\u0430 \u0443\u0441\u043b\u0443\u0433\u0443, \u0441\u043e\u043c',
    save: '\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c',
    edit: '\u0420\u0435\u0434\u0430\u043a\u0442\u0438\u0440\u043e\u0432\u0430\u0442\u044c',
    saveChanges: '\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u0438\u0437\u043c\u0435\u043d\u0435\u043d\u0438\u044f',
    errorTitle: '\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044c \u0441\u043c\u0435\u043d\u0443',
    retry: '\u041e\u0431\u043d\u043e\u0432\u0438\u0442\u044c',
    nonStaff: '\u0412\u044b \u043d\u0435 \u044f\u0432\u043b\u044f\u0435\u0442\u0435\u0441\u044c \u0441\u043e\u0442\u0440\u0443\u0434\u043d\u0438\u043a\u043e\u043c',
};

describe('ShiftQuickScreen', () => {
    const mockedApiRequest = apiRequest as jest.MockedFunction<typeof apiRequest>;
    const mockedSupabase = supabase as unknown as {
        from: jest.Mock;
    };
    const secureStorage = new Map<string, string>();

    const renderWithProviders = (component: React.ReactElement) => {
        const queryClient = createTestQueryClient();

        return render(<QueryClientProvider client={queryClient}>{component}</QueryClientProvider>);
    };

    const mockStaff = (cards: StaffInfo[] = [staffCard({ id: 'staff-1', full_name: 'Test Staff' })], error: Error | null = null) => {
        mockedSupabase.from.mockReturnValue(staffCardsQuery(cards, error));
    };
    const staffHeader = { 'x-kezek-staff-id': 'staff-1' };

    const financeData = (overrides: Record<string, unknown> = {}) => ({
        today: {
            exists: false,
            status: 'none',
            shift: null,
            items: [],
            ...(overrides.today as Record<string, unknown> | undefined),
        },
        staffPercentMaster: 60,
        staffPercentSalon: 40,
        hourlyRate: null,
        currentHoursWorked: null,
        currentGuaranteedAmount: null,
        isDayOff: false,
        ...overrides,
    });

    const savedResponse = (options?: { body?: unknown }) => {
        if (typeof options?.body !== 'string') return { ok: true };
        const payload = JSON.parse(options.body);
        return { ok: true, data: { shiftId: payload.expectedShiftId, revision: payload.expectedRevision + 1,
            items: payload.items.map((item: Record<string, unknown>, index: number) => ({ ...item, id: item.id ?? item.clientId ?? 'saved-' + index })) } };
    };

    beforeEach(() => {
        secureStorage.clear();
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) =>
            secureStorage.has(key) ? secureStorage.get(key) ?? null : null,
        );
        (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => {
            secureStorage.set(key, value);
        });
        (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => {
            secureStorage.delete(key);
        });
        mockStaff();
        mockedApiRequest.mockImplementation(async (endpoint: string, options) => {
            if (endpoint === '/api/staff/finance') {
                return {
                    ok: true,
                    data: financeData(),
                };
            }

            return savedResponse(options);
        });
    });

    afterEach(() => {
        onlineManager.setOnline(true);
        mockedApiRequest.mockReset();
        jest.mocked(readShiftPosition).mockClear();
        mockedSupabase.from.mockReset();
        (SecureStore.getItemAsync as jest.Mock).mockReset();
        (SecureStore.setItemAsync as jest.Mock).mockReset();
        (SecureStore.deleteItemAsync as jest.Mock).mockReset();
    });

    test('renders idle shift workspace and open action', async () => {
        renderWithProviders(<ShiftQuickScreen />);

        // The header says "Моя смена"; the screen does not repeat it.
        expect(screen.queryByText(TEXT.title)).toBeNull();
        expect(await screen.findByText(TEXT.idleStatus)).toBeTruthy();
        expect(await screen.findByText(TEXT.openShift)).toBeTruthy();
        expect(mockedApiRequest).toHaveBeenCalledWith('/api/staff/finance', { headers: staffHeader });
    });

    test('opens shift through staff shift API', async () => {
        renderWithProviders(<ShiftQuickScreen />);

        fireEvent.press(await screen.findByText(TEXT.openShift));

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith('/api/staff/shift/open', { method: 'POST', headers: staffHeader });
        });
        // A position is slow and most businesses do not need it.
        expect(readShiftPosition).not.toHaveBeenCalled();
    });

    test('reads the position only when the business asks for it, then opens the shift with it', async () => {
        const base = mockedApiRequest.getMockImplementation()!;
        mockedApiRequest.mockImplementation(async (endpoint: string, options) => {
            if (endpoint === '/api/staff/shift/open' && !options?.body) {
                throw Object.assign(new Error('location'), { status: 400, code: 'location_required', details: { error: 'location_required' } });
            }
            return base(endpoint, options);
        });
        renderWithProviders(<ShiftQuickScreen />);

        fireEvent.press(await screen.findByText(TEXT.openShift));

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith('/api/staff/shift/open', { method: 'POST', headers: staffHeader, body: JSON.stringify(POSITION) });
        });
        expect(readShiftPosition).toHaveBeenCalledTimes(1);
    });

    test('renders active shift add-client form and saves items', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string, options) => {
            if (endpoint === '/api/staff/finance') {
                return {
                    ok: true,
                    data: financeData({
                        today: {
                            exists: true,
                            status: 'open',
                            shift: {
                                id: 'shift-1',
                                ledger_revision: 3,
                                shift_date: '2026-06-03',
                                status: 'open',
                                opened_at: '2026-06-03T08:00:00.000Z',
                                total_amount: 0,
                                consumables_amount: 0,
                                master_share: 0,
                                salon_share: 0,
                                hours_worked: null,
                                hourly_rate: null,
                                guaranteed_amount: 0,
                            },
                            items: [],
                        },
                    }),
                };
            }

            return savedResponse(options);
        });

        renderWithProviders(<ShiftQuickScreen />);

        expect(await screen.findByText(TEXT.activeStatus)).toBeTruthy();
        fireEvent.press(await screen.findByText(TEXT.addClient));
        fireEvent.changeText(await screen.findByPlaceholderText(TEXT.clientName), 'Client One');
        fireEvent.changeText(await screen.findByPlaceholderText(TEXT.service), 'Haircut');
        fireEvent.changeText(await screen.findByLabelText(TEXT.amount), '500');
        fireEvent.press(await screen.findByText(TEXT.save));

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith(
                '/api/staff/shift/items',
                expect.objectContaining({ method: 'POST' }),
            );
        });
    });

    test('edits existing manual shift client item', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string, options) => {
            if (endpoint === '/api/staff/finance') {
                return {
                    ok: true,
                    data: financeData({
                        today: {
                            exists: true,
                            status: 'open',
                            shift: {
                                id: 'shift-1',
                                ledger_revision: 3,
                                shift_date: '2026-06-03',
                                status: 'open',
                                opened_at: '2026-06-03T08:00:00.000Z',
                                total_amount: 500,
                                consumables_amount: 100,
                                master_share: 300,
                                salon_share: 300,
                                hours_worked: null,
                                hourly_rate: null,
                                guaranteed_amount: 0,
                            },
                            items: [
                                {
                                    id: 'item-1',
                                    clientName: 'Client One',
                                    serviceName: 'Haircut',
                                    serviceAmount: 500,
                                    consumablesAmount: 100,
                                    bookingId: null,
                                    createdAt: '2026-06-03T08:30:00.000Z',
                                },
                            ],
                        },
                    }),
                };
            }

            return savedResponse(options);
        });

        renderWithProviders(<ShiftQuickScreen />);

        fireEvent.press(await screen.findByText(TEXT.edit));
        fireEvent.changeText(await screen.findByLabelText(TEXT.amount), '650');
        fireEvent.press(await screen.findByText(TEXT.saveChanges));

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith(
                '/api/staff/shift/items',
                expect.objectContaining({
                    method: 'POST',
                    body: expect.stringContaining('"serviceAmount":650'),
                }),
            );
        });

        const updateCall = mockedApiRequest.mock.calls.find(
            ([endpoint, options]) =>
                endpoint === '/api/staff/shift/items' &&
                typeof options === 'object' &&
                typeof options?.body === 'string' &&
                options.body.includes('"serviceAmount":650'),
        );
        expect(updateCall?.[1]).toEqual(
            expect.objectContaining({
                body: expect.stringContaining('"id":"item-1"'),
            }),
        );
    });

    test('keeps failed offline item queued and clears it after successful retry', async () => {
        let isOnline = false;
        mockedApiRequest.mockImplementation(async (endpoint: string, options) => {
            if (endpoint === '/api/staff/finance') {
                return {
                    ok: true,
                    data: financeData({
                        today: {
                            exists: true,
                            status: 'open',
                            shift: {
                                id: 'shift-1',
                                ledger_revision: 3,
                                shift_date: '2026-06-06',
                                status: 'open',
                                opened_at: '2026-06-06T08:00:00.000Z',
                                total_amount: 0,
                                consumables_amount: 0,
                                master_share: 0,
                                salon_share: 0,
                                hours_worked: null,
                                hourly_rate: null,
                                guaranteed_amount: 0,
                            },
                            items: [],
                        },
                    }),
                };
            }

            if (endpoint === '/api/staff/shift/items' && !isOnline) {
                throw new Error('Network request failed');
            }

            return savedResponse(options);
        });

        renderWithProviders(<ShiftQuickScreen />);

        expect(await screen.findByText(TEXT.activeStatus)).toBeTruthy();
        // The phone knows that there is no connection: the row must still reach the queue on the phone, not wait in memory (B-099).
        onlineManager.setOnline(false);
        fireEvent.press(await screen.findByText(TEXT.addClient));
        fireEvent.changeText(await screen.findByPlaceholderText(TEXT.clientName), 'Offline Client');
        fireEvent.changeText(await screen.findByPlaceholderText(TEXT.service), 'Offline Cut');
        fireEvent.changeText(await screen.findByLabelText(TEXT.amount), '700');
        fireEvent.press(await screen.findByText(TEXT.save));

        await waitFor(async () => {
            expect(await getOfflineQueue(queueOwner)).toEqual([
                expect.objectContaining({
                    type: 'addItem',
                }),
            ]);
        });
        expect(await screen.findByText(/1 изменение ждёт отправки/)).toBeTruthy();

        isOnline = true;
        act(() => onlineManager.setOnline(true));
        fireEvent.press(await screen.findByText(TEXT.retry));

        await waitFor(async () => {
            expect(await getOfflineQueue(queueOwner)).toEqual([]);
        });
        const itemCalls = mockedApiRequest.mock.calls.filter(([endpoint]) => endpoint === '/api/staff/shift/items');
        expect(itemCalls).toHaveLength(2);
        // The first attempt and its replay both act as the card that created the command.
        for (const [, options] of itemCalls) {
            expect(options?.headers).toEqual({ 'Content-Type': 'application/json', ...staffHeader });
        }
    });

    test('does not report an offline operation as queued when secure storage fails', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string, options) => {
            if (endpoint === '/api/staff/finance') {
                return {
                    ok: true,
                    data: financeData({
                        today: {
                            exists: true,
                            status: 'open',
                            shift: {
                                id: 'shift-1',
                                ledger_revision: 3,
                                shift_date: '2026-06-09',
                                status: 'open',
                                opened_at: '2026-06-09T08:00:00.000Z',
                                total_amount: 0,
                                consumables_amount: 0,
                                master_share: 0,
                                salon_share: 0,
                                hours_worked: null,
                                hourly_rate: null,
                                guaranteed_amount: 0,
                            },
                            items: [],
                        },
                    }),
                };
            }

            if (endpoint === '/api/staff/shift/items') {
                throw new Error('Network request failed');
            }

            return savedResponse(options);
        });
        (SecureStore.setItemAsync as jest.Mock).mockImplementation(
            async (key: string, value: string) => {
                if (key.startsWith(shiftQueueKey(queueOwner))) {
                    throw new Error('secure store unavailable');
                }
                secureStorage.set(key, value);
            },
        );

        renderWithProviders(<ShiftQuickScreen />);

        expect(await screen.findByText(TEXT.activeStatus)).toBeTruthy();
        // The phone knows that there is no connection: the row must still reach the queue on the phone, not wait in memory (B-099).
        onlineManager.setOnline(false);
        fireEvent.press(await screen.findByText(TEXT.addClient));
        fireEvent.changeText(await screen.findByPlaceholderText(TEXT.clientName), 'Offline Client');
        fireEvent.press(await screen.findByText(TEXT.save));

        expect(
            await screen.findAllByText('Не удалось добавить клиента. Попробуйте снова.'),
        ).not.toHaveLength(0);
        expect(await getOfflineQueue(queueOwner)).toEqual([]);
        expect(screen.queryByText(/сохранён в очередь/i)).toBeNull();
    });

    test('renders explicit load error when finance API fails without cache', async () => {
        mockedApiRequest.mockRejectedValue(new Error('UNAUTHORIZED'));

        renderWithProviders(<ShiftQuickScreen />);

        expect(await screen.findByText(TEXT.errorTitle, {}, { timeout: 5000 })).toBeTruthy();
        expect(await screen.findByText(TEXT.retry)).toBeTruthy();
    });

    test('renders non-staff state when staff lookup returns no active staff row', async () => {
        mockStaff([]);

        renderWithProviders(<ShiftQuickScreen />);

        expect(await screen.findByText(TEXT.nonStaff)).toBeTruthy();
    });

    test('a master of two businesses without a choice is sent to the Work tab (ARCH-02)', async () => {
        mockStaff([
            staffCard({ id: 'staff-1', biz_id: 'biz-1', created_at: '2026-01-01T08:00:00.000Z' }),
            staffCard({ id: 'staff-2', biz_id: 'biz-2', created_at: '2026-02-01T08:00:00.000Z' }),
        ]);

        renderWithProviders(<ShiftQuickScreen />);

        expect(await screen.findByText('Выберите бизнес на вкладке «Работа»')).toBeTruthy();
        expect(screen.queryByText(TEXT.nonStaff)).toBeNull();
        expect(mockedApiRequest).not.toHaveBeenCalled();

        fireEvent.press(screen.getByText('Открыть вкладку «Работа»'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Staff' });
    });

    test('works as the remembered business of a master of two businesses (ARCH-02)', async () => {
        secureStorage.set('kezek_staff_selection_test-user-id', 'staff-2');
        mockStaff([
            staffCard({ id: 'staff-1', biz_id: 'biz-1', created_at: '2026-01-01T08:00:00.000Z' }),
            staffCard({ id: 'staff-2', biz_id: 'biz-2', created_at: '2026-02-01T08:00:00.000Z' }),
        ]);

        renderWithProviders(<ShiftQuickScreen />);

        fireEvent.press(await screen.findByText(TEXT.openShift));

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith('/api/staff/shift/open', {
                method: 'POST',
                headers: { 'x-kezek-staff-id': 'staff-2' },
            });
        });
        expect(mockedApiRequest).toHaveBeenCalledWith('/api/staff/finance', { headers: { 'x-kezek-staff-id': 'staff-2' } });
        expect(mockedApiRequest.mock.calls.some(([, options]) => JSON.stringify(options?.headers ?? {}).includes('staff-1'))).toBe(false);
    });

    test('a very short closed shift shows «Отработано 0 мин», not a dash', async () => {
        const closedShift = {
            id: 'shift-1', ledger_revision: 4, shift_date: '2026-06-03', status: 'closed', opened_at: '2026-06-03T08:00:00.000Z',
            closed_at: '2026-06-03T08:01:00.000Z', total_amount: 0, consumables_amount: 0, master_share: 0, salon_share: 0,
            hours_worked: 0, hourly_rate: null, guaranteed_amount: 0,
        };
        mockedApiRequest.mockImplementation(async (endpoint: string, options) => endpoint === '/api/staff/finance'
            ? { ok: true, data: financeData({ today: { exists: true, status: 'closed', shift: closedShift, items: [] } }) }
            : savedResponse(options));

        renderWithProviders(<ShiftQuickScreen />);

        expect((await screen.findAllByText('0 мин', {}, { timeout: 4000 })).length).toBeGreaterThan(0);
        expect(screen.getAllByText('Отработано').length).toBeGreaterThan(0);
    });

    test('the add-client form fills from today bookings and the master services; a booking row is saved linked', async () => {
        const openShift = {
            id: 'shift-1', ledger_revision: 3, shift_date: '2026-06-03', status: 'open', opened_at: '2026-06-03T08:00:00.000Z',
            total_amount: 0, consumables_amount: 0, master_share: 0, salon_share: 0, hours_worked: null, hourly_rate: null, guaranteed_amount: 0,
        };
        mockedApiRequest.mockImplementation(async (endpoint: string, options) => {
            if (endpoint === '/api/staff/finance') {
                return { ok: true, data: financeData({
                    today: { exists: true, status: 'open', shift: openShift, items: [] },
                    bookings: [{ id: '11111111-1111-4111-8111-111111111111', client_name: 'Айгуль', client_phone: null,
                        start_at: '2026-06-03T09:00:00.000Z', services: { name_ru: 'Стрижка', service_id: 'svc-cut' } }],
                }) };
            }
            return savedResponse(options);
        });
        const services = [
            { is_active: true, services: { id: 'svc-cut', name_ru: 'Стрижка', duration_min: 30, price_from: 500, price_to: 800, active: true } },
            { is_active: true, services: { id: 'svc-beard', name_ru: 'Борода', duration_min: 20, price_from: 300, price_to: null, active: true } },
        ];
        mockedSupabase.from.mockImplementation((table: string) => table === 'service_staff'
            ? supabaseQueryStub({ data: services, error: null })
            : staffCardsQuery([staffCard({ id: 'staff-1', full_name: 'Test Staff' })]));

        renderWithProviders(<ShiftQuickScreen />);
        fireEvent.press(await screen.findByText(TEXT.addClient));

        // A service chip fills the service and its price; the amount stays editable.
        fireEvent.press(await screen.findByTestId('shift-quick-service-pick-svc-beard', {}, { timeout: 5000 }));
        expect(screen.getByPlaceholderText(TEXT.service).props.value).toBe('Борода');
        expect(screen.getByLabelText(TEXT.amount).props.value).toBe('300');
        fireEvent.changeText(screen.getByLabelText(TEXT.amount), '350');
        expect(screen.getByLabelText(TEXT.amount).props.value).toBe('350');

        // A booking fills the client, its service and the catalog price of that service (found by id): 500..800 → 650.
        fireEvent.press(screen.getByTestId('shift-quick-booking-pick-11111111-1111-4111-8111-111111111111'));
        expect(screen.getByPlaceholderText(TEXT.clientName).props.value).toBe('Айгуль');
        expect(screen.getByPlaceholderText(TEXT.service).props.value).toBe('Стрижка');
        expect(screen.getByLabelText(TEXT.amount).props.value).toBe('650');
        fireEvent.press(screen.getByText(TEXT.save));

        await waitFor(() => expect(mockedApiRequest).toHaveBeenCalledWith('/api/staff/shift/items', expect.objectContaining({ method: 'POST' })));
        const call = mockedApiRequest.mock.calls.find(([endpoint]) => endpoint === '/api/staff/shift/items');
        const body = JSON.parse(call?.[1]?.body as string);
        expect(body.items).toEqual([expect.objectContaining({
            clientName: 'Айгуль', serviceName: 'Стрижка', serviceAmount: 650, bookingId: '11111111-1111-4111-8111-111111111111',
        })]);
    });

    describe('payment method, tip and discount of a line (wave 2a)', () => {
        const openShift = {
            id: 'shift-1', ledger_revision: 3, shift_date: '2026-06-03', status: 'open', opened_at: '2026-06-03T08:00:00.000Z',
            total_amount: 500, consumables_amount: 0, master_share: 0, salon_share: 0, hours_worked: null, hourly_rate: null, guaranteed_amount: 0,
        };
        const bookingRow = {
            id: 'item-b', clientName: 'Айгуль', serviceName: 'Стрижка', serviceAmount: 400, consumablesAmount: 0,
            bookingId: '11111111-1111-4111-8111-111111111111', createdAt: '2026-06-03T08:30:00.000Z',
            paymentMethod: 'cash', tipAmount: 0, discountAmount: 100,
        };
        const manualRow = { id: 'item-m', clientName: 'Бакыт', serviceName: 'Борода', serviceAmount: 300, consumablesAmount: 0, bookingId: null };
        const mockShift = (items: unknown[], save: (options?: RequestInit) => unknown = savedResponse) => {
            mockedApiRequest.mockImplementation(async (endpoint: string, options) => {
                if (endpoint === '/api/staff/finance') {
                    return { ok: true, data: financeData({ today: { exists: true, status: 'open', shift: openShift, items } }) };
                }
                return save(options);
            });
        };
        const savedBody = () => {
            const call = mockedApiRequest.mock.calls.find(([endpoint]) => endpoint === '/api/staff/shift/items');
            return JSON.parse(call?.[1]?.body as string);
        };

        test('a saved booking row shows its promotion discount and is edited (card, tip) without losing its booking', async () => {
            mockShift([bookingRow]);
            renderWithProviders(<ShiftQuickScreen />);

            expect(await screen.findByText('Скидка по акции: 100 сом — оплачивает бизнес')).toBeTruthy();
            // A booking row is never removed: the server keeps it once saved.
            expect(screen.queryByLabelText(/Удалить/)).toBeNull();

            fireEvent.press(screen.getByText(TEXT.edit));
            expect(await screen.findByTestId('shift-quick-booking-locked')).toBeTruthy();
            expect(screen.getByPlaceholderText(TEXT.clientName).props.editable).toBe(false);
            fireEvent.press(screen.getByTestId('shift-line-payment-card'));
            fireEvent.changeText(screen.getByTestId('shift-line-tip'), '150');
            fireEvent.press(screen.getByText(TEXT.saveChanges));

            await waitFor(() => expect(mockedApiRequest).toHaveBeenCalledWith('/api/staff/shift/items', expect.objectContaining({ method: 'POST' })));
            const [item] = savedBody().items;
            expect(item).toEqual(expect.objectContaining({
                id: 'item-b', bookingId: '11111111-1111-4111-8111-111111111111', clientName: 'Айгуль', paymentMethod: 'card', tipAmount: 150,
            }));
            // The discount is the server's own figure; the app never sends it back.
            expect(item).not.toHaveProperty('discountAmount');
        });

        test('a package line shows «Пакет» read-only and leaves its method to the server', async () => {
            mockShift([{ ...bookingRow, paymentMethod: 'package', serviceAmount: 0 }]);
            renderWithProviders(<ShiftQuickScreen />);

            fireEvent.press(await screen.findByText(TEXT.edit));
            expect(await screen.findByTestId('shift-line-payment-package')).toBeTruthy();
            expect(screen.queryByTestId('shift-line-payment-card')).toBeNull();
            fireEvent.press(screen.getByText(TEXT.saveChanges));

            await waitFor(() => expect(mockedApiRequest).toHaveBeenCalledWith('/api/staff/shift/items', expect.objectContaining({ method: 'POST' })));
            expect(savedBody().items[0]).not.toHaveProperty('paymentMethod');
        });

        test('a gift certificate is put on a saved line by its code, read again from the server, and taken off', async () => {
            const sent: unknown[] = [];
            let row: Record<string, unknown> = { ...manualRow, serviceAmount: 700 };
            mockedApiRequest.mockImplementation(async (endpoint: string, options) => {
                if (endpoint === '/api/staff/finance') {
                    return { ok: true, data: financeData({ today: { exists: true, status: 'open', shift: { ...openShift, ledger_revision: 3 + sent.length }, items: [row] } }) };
                }
                if (endpoint !== '/api/staff/shift/certificate') return { ok: true };
                const body = JSON.parse(options?.body as string);
                expect(options?.headers).toEqual(expect.objectContaining(staffHeader));
                sent.push(body);
                row = body.code ? { ...row, certificateId: 'cert-1', certificateAmount: 500 } : { ...manualRow, serviceAmount: 700 };
                return { ok: true, data: { itemId: 'item-m', certificateId: body.code ? 'cert-1' : null, certificateAmount: body.code ? 500 : 0, left: 0, revision: 3 + sent.length } };
            });
            renderWithProviders(<ShiftQuickScreen />);

            fireEvent.press(await screen.findByTestId('shift-line-certificate-item-m'));
            fireEvent.changeText(screen.getByTestId('line-certificate-code'), 'abc');
            fireEvent.press(screen.getByTestId('line-certificate-apply'));
            expect(screen.getByText('В коде 12 букв и цифр. Проверьте его.')).toBeTruthy();
            expect(sent).toEqual([]);
            fireEvent.changeText(screen.getByTestId('line-certificate-code'), 'https://kelchi.kg/g/7KQM2X9DVT4B');
            fireEvent.press(screen.getByTestId('line-certificate-apply'));

            expect(await screen.findByText('Списано 500 сом. На сертификате осталось 0 сом.')).toBeTruthy();
            expect(await screen.findByText('Гость доплачивает 200 сом')).toBeTruthy();
            fireEvent.press(screen.getByTestId('line-certificate-remove'));
            expect(await screen.findByText('Сертификат снят, сумма вернулась на него.')).toBeTruthy();
            expect(sent).toEqual([{ itemId: 'item-m', code: '7KQM2X9DVT4B', expectedRevision: 3 }, { itemId: 'item-m', code: null, expectedRevision: 4 }]);
            expect(await getOfflineQueue(queueOwner)).toEqual([]);
        });

        test('the part a certificate paid is shown and never sent back with the line', async () => {
            mockShift([{ ...manualRow, certificateId: 'cert-1', certificateAmount: 300 }]);
            renderWithProviders(<ShiftQuickScreen />);
            expect(await screen.findByText('Сертификат: 300 сом')).toBeTruthy();
            fireEvent.press(screen.getByText(TEXT.edit));
            fireEvent.press(await screen.findByText(TEXT.saveChanges));
            await waitFor(() => expect(mockedApiRequest).toHaveBeenCalledWith('/api/staff/shift/items', expect.objectContaining({ method: 'POST' })));
            expect(Object.keys(savedBody().items[0]).filter((key) => key.startsWith('certificate'))).toEqual([]);
        });

        test('the server refusing a booking row change (409) is explained and nothing is queued', async () => {
            const locked = 'Строку с записью клиента нельзя удалить или привязать к другой записи после сохранения.';
            mockShift([manualRow], () => { throw Object.assign(new Error(locked), { status: 409 }); });
            renderWithProviders(<ShiftQuickScreen />);

            fireEvent.press(await screen.findByText(TEXT.edit));
            fireEvent.press(await screen.findByTestId('shift-line-payment-transfer'));
            fireEvent.press(screen.getByText(TEXT.saveChanges));

            expect(await screen.findByText(locked)).toBeTruthy();
            expect(await getOfflineQueue(queueOwner)).toEqual([]);
        });
    });

    test('a closed shift sums up the top-up, the tips and the forgotten-shift mark (wave 2a)', async () => {
        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint === '/api/staff/finance') {
                return { ok: true, data: financeData({ today: { exists: true, status: 'closed', items: [], shift: {
                    id: 'shift-1', ledger_revision: 5, shift_date: '2026-06-03', status: 'closed', opened_at: '2026-06-03T03:00:00.000Z',
                    closed_at: '2026-06-03T13:00:00.000Z', total_amount: 500, consumables_amount: 0, master_share: 900, salon_share: -400,
                    hours_worked: 9, hourly_rate: 100, guaranteed_amount: 900, topup_amount: 600, tips_amount: 250, auto_closed: true,
                } } }) };
            }
            return { ok: true };
        });
        renderWithProviders(<ShiftQuickScreen />);

        expect(await screen.findByText('Закрыта автоматически — проверьте часы')).toBeTruthy();
        expect(screen.getByText('Доплата до гарантированного минимума')).toBeTruthy();
        expect(screen.getByText(/^600\s/)).toBeTruthy();
        expect(screen.getByText('Чаевые')).toBeTruthy();
        expect(screen.getByText(/^250\s/)).toBeTruthy();
    });
});
