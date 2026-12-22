import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import ShiftsScreen from '../../screens/ShiftsScreen';
import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { staffCard, staffCardsQuery } from '../staffCards';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { id: 'test-user-id' },
    }),
}));

jest.mock('../../lib/api', () => ({
    apiRequest: jest.fn(),
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, popTo: mockNavigate }),
}));

describe('ShiftsScreen', () => {
    const mockedApiRequest = apiRequest as jest.MockedFunction<typeof apiRequest>;
    const mockedSupabase = supabase as unknown as {
        from: jest.Mock;
    };

    const renderWithProviders = (component: React.ReactElement) => {
        const queryClient = createTestQueryClient();

        return render(<QueryClientProvider client={queryClient}>{component}</QueryClientProvider>);
    };

    beforeEach(() => {
        mockedSupabase.from.mockReturnValue(staffCardsQuery([staffCard({ id: 'staff-1', full_name: 'Test Staff' })]));

        mockedApiRequest.mockImplementation(async (endpoint: string) => {
            if (endpoint.includes('/api/dashboard/staff/staff-1/finance/stats')) {
                return {
                    ok: true,
                    data: {
                        stats: {
                            period: 'day',
                            dateFrom: '2026-03-30',
                            dateTo: '2026-03-30',
                            staffName: 'Test Staff',
                            shiftsCount: 1,
                            openShiftsCount: 0,
                            closedShiftsCount: 1,
                            totalAmount: 1000,
                            totalMaster: 600,
                            totalSalon: 400,
                            totalConsumables: 50,
                            totalLateMinutes: 0,
                            totalClients: 1,
                            totalBaseMasterShare: 600,
                            totalBaseSalonShare: 450,
                            shifts: [],
                        },
                    },
                };
            }

            return { ok: true };
        });
    });

    afterEach(() => {
        mockedApiRequest.mockReset();
    });

    test('renders shifts screen header data', async () => {
        renderWithProviders(<ShiftsScreen />);

        expect(await screen.findByText('Test Staff')).toBeTruthy();
    });

    test('changes stats query when period filter changes', async () => {
        renderWithProviders(<ShiftsScreen />);

        fireEvent.press(await screen.findByText('Месяц'));

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith(
                expect.stringMatching(/period=month&date=\d{4}-\d{2}$/),
            );
        });

        fireEvent.press(await screen.findByText('Год'));

        await waitFor(() => {
            expect(mockedApiRequest).toHaveBeenCalledWith(
                expect.stringMatching(/period=year&date=\d{4}$/),
            );
        });
    });

    test('renders retry action when stats request fails', async () => {
        mockedApiRequest.mockRejectedValue(new Error('UNAUTHORIZED'));

        renderWithProviders(<ShiftsScreen />);

        expect(await screen.findByText('Не удалось загрузить историю смен', {}, { timeout: 5000 })).toBeTruthy();
        expect(await screen.findByText('Повторить')).toBeTruthy();
    });

    test('renders totals and expanded shift item consistently', async () => {
        mockedApiRequest.mockResolvedValue({
            ok: true,
            data: {
                stats: {
                    period: 'day',
                    dateFrom: '2026-06-06',
                    dateTo: '2026-06-06',
                    staffName: 'Test Staff',
                    shiftsCount: 1,
                    openShiftsCount: 0,
                    closedShiftsCount: 1,
                    totalAmount: 800,
                    totalMaster: 480,
                    totalSalon: 440,
                    totalConsumables: 120,
                    totalLateMinutes: 0,
                    totalClients: 1,
                    totalBaseMasterShare: 480,
                    totalBaseSalonShare: 440,
                    shifts: [
                        {
                            id: 'shift-1',
                            shift_date: '2026-06-06',
                            status: 'closed',
                            opened_at: '2026-06-06T11:00:00.000Z',
                            closed_at: '2026-06-06T12:00:00.000Z',
                            total_amount: 800,
                            consumables_amount: 120,
                            base_master_share: 480,
                            base_salon_share: 440,
                            master_share: 480,
                            salon_share: 440,
                            late_minutes: 0,
                            hours_worked: 1,
                            hourly_rate: null,
                            guaranteed_amount: 0,
                            items: [
                                {
                                    id: 'item-1',
                                    client_name: 'F3 Client',
                                    service_name: 'Haircut',
                                    service_amount: 800,
                                    consumables_amount: 120,
                                    note: null,
                                    booking_id: null,
                                    created_at: '2026-06-06T11:30:00.000Z',
                                },
                            ],
                        },
                    ],
                },
            },
        });

        renderWithProviders(<ShiftsScreen />);

        // The master's key number is their earnings: the hero tile and the shift headline.
        expect(await screen.findAllByText('480 сом')).toHaveLength(2);
        expect(screen.getByText('Ваш заработок')).toBeTruthy();
        // The percent is that same amount over the services turnover.
        expect(screen.getByText('60% от выручки за услуги')).toBeTruthy();
        expect(screen.getByText('800 сом')).toBeTruthy();
        // The salon's share is the owner's figure: the master does not see it (FINANCE_RULES glossary).
        expect(screen.queryByText('440 сом')).toBeNull();
        expect(screen.getByText('Выручка: 800 сом')).toBeTruthy();
        expect(screen.queryByText('Бизнесу: 440 сом')).toBeNull();
        expect(screen.getByText('Отработано: 1 ч')).toBeTruthy();
        expect(screen.queryByText(/За выход/)).toBeNull();
        expect(await screen.findByText('1 клиент')).toBeTruthy();

        fireEvent.press(await screen.findByText('6 июня 2026'));

        expect(await screen.findByText('F3 Client')).toBeTruthy();
        expect(await screen.findByText('Haircut')).toBeTruthy();
        expect(await screen.findAllByText('Расходники: 120 сом')).toHaveLength(2);
    });

    test('renders guaranteed payout against the base employee share', async () => {
        mockedApiRequest.mockResolvedValue({
            ok: true,
            data: {
                stats: {
                    period: 'day',
                    dateFrom: '2026-06-06',
                    dateTo: '2026-06-06',
                    staffName: 'Test Staff',
                    shiftsCount: 1,
                    openShiftsCount: 0,
                    closedShiftsCount: 1,
                    totalAmount: 1000,
                    totalMaster: 800,
                    totalSalon: 210,
                    totalConsumables: 10,
                    totalLateMinutes: 0,
                    totalClients: 0,
                    totalBaseMasterShare: 600,
                    totalBaseSalonShare: 410,
                    totalGuaranteedAmount: 800,
                    hasGuaranteedPayment: true,
                    shifts: [
                        {
                            id: 'guaranteed-shift',
                            shift_date: '2026-06-06',
                            status: 'closed',
                            opened_at: '2026-06-06T11:00:00.000Z',
                            closed_at: '2026-06-06T12:00:00.000Z',
                            total_amount: 1000,
                            consumables_amount: 10,
                            base_master_share: 600,
                            base_salon_share: 410,
                            master_share: 800,
                            salon_share: 210,
                            late_minutes: 0,
                            hours_worked: 8,
                            hourly_rate: 100,
                            guaranteed_amount: 800,
                            items: [],
                        },
                    ],
                },
            },
        });

        renderWithProviders(<ShiftsScreen />);

        // The stored final share (the minimum already applied) is the headline and the hero.
        expect(await screen.findAllByText('800 сом')).toHaveLength(2);
        expect(screen.getByText('80% от выручки за услуги')).toBeTruthy();
        expect(screen.getByText('Минимум за часы: 800 сом')).toBeTruthy();
        expect(screen.getByText('если доля меньше, бизнес доплатит до минимума')).toBeTruthy();
        expect(screen.getByText('По проценту: 600 сом')).toBeTruthy();
        // Hours and money have their own labels: never «За выход: 8 ч».
        expect(screen.getByText('Отработано: 8 ч')).toBeTruthy();
        expect(screen.queryByText(/За выход/)).toBeNull();
    });

    test('derives revenue percentages from the legacy stats contract', async () => {
        mockedApiRequest.mockResolvedValue({
            ok: true,
            data: {
                stats: {
                    period: 'day',
                    dateFrom: '2026-06-06',
                    dateTo: '2026-06-06',
                    staffName: 'Test Staff',
                    shiftsCount: 1,
                    openShiftsCount: 0,
                    closedShiftsCount: 1,
                    totalAmount: 800,
                    totalMaster: 480,
                    totalSalon: 440,
                    totalConsumables: 120,
                    totalLateMinutes: 0,
                    totalClients: 0,
                    totalBaseMasterShare: 0,
                    totalGuaranteedAmount: 0,
                    hasGuaranteedPayment: false,
                    shifts: [],
                },
            },
        });

        renderWithProviders(<ShiftsScreen />);

        expect(await screen.findByText('60% от выручки за услуги')).toBeTruthy();
        expect(screen.queryByText(/от выручки$/)).toBeNull();
    });

    test('renders successful empty state when selected period has no shifts', async () => {
        renderWithProviders(<ShiftsScreen />);

        expect(await screen.findByText('Нет смен')).toBeTruthy();
        expect(await screen.findByText('За выбранный период смен не найдено')).toBeTruthy();
    });

    test('a master of two businesses without a choice is sent to the Work tab (ARCH-02)', async () => {
        mockedSupabase.from.mockReturnValue(staffCardsQuery([
            staffCard({ id: 'staff-1', biz_id: 'biz-1', created_at: '2026-01-01T08:00:00.000Z' }),
            staffCard({ id: 'staff-2', biz_id: 'biz-2', created_at: '2026-02-01T08:00:00.000Z' }),
        ]));

        renderWithProviders(<ShiftsScreen />);

        expect(await screen.findByText('Выберите бизнес на вкладке «Работа»')).toBeTruthy();
        expect(screen.queryByText('Вы не являетесь сотрудником')).toBeNull();
        expect(mockedApiRequest).not.toHaveBeenCalled();

        fireEvent.press(screen.getByText('Открыть вкладку «Работа»'));
        expect(mockNavigate).toHaveBeenCalledWith('Main', { screen: 'Staff' });
    });
});

