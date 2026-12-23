import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import CabinetScreen from '../../screens/CabinetScreen';
import { apiRequest } from '../../lib/api';
import { loadOfflineBookings } from '../../lib/offlineBookingsStorage';
import { supabase } from '../../lib/supabase';
import { NavigationSessionProvider } from '../../navigation/NavigationSessionContext';
import { shouldStackCabinetHeader } from '../../screens/cabinet/CabinetScreenSections';
import { createTestQueryClient } from '../testQueryClient';

/** An upcoming day (a fixed date became the past on 3 Dec 2026 and the booking moved to the history). */
const UPCOMING_DAY = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

jest.mock('../../lib/api', () => ({
    apiRequest: jest.fn(),
}));

jest.mock('../../lib/offlineBookingsStorage', () => ({
    loadOfflineBookings: jest.fn(async () => null),
    saveOfflineBookings: jest.fn(async () => undefined),
}));

describe('CabinetScreen', () => {
    const mockedApiRequest = apiRequest as jest.MockedFunction<typeof apiRequest>;
    const mockedSupabase = supabase as unknown as {
        auth: {
            getUser: jest.Mock;
        };
    };

    const renderWithProviders = (component: React.ReactElement) => {
        const queryClient = createTestQueryClient();

        return render(<QueryClientProvider client={queryClient}>{component}</QueryClientProvider>);
    };

    beforeEach(() => {
        mockedSupabase.auth.getUser.mockResolvedValue({
            data: {
                user: {
                    id: 'test-user-id',
                    email: 'test@example.com',
                    phone: null,
                },
            },
            error: null,
        });

        mockedApiRequest.mockResolvedValue([]);
    });

    afterEach(() => {
        mockedApiRequest.mockReset();
        mockedSupabase.auth.getUser.mockReset();
    });

    test('renders cabinet screen root', async () => {
        renderWithProviders(<CabinetScreen />);

        expect(await screen.findByTestId('cabinet-screen')).toBeTruthy();
    });

    test('renders cabinet screen user label', async () => {
        renderWithProviders(<CabinetScreen />);

        expect(await screen.findByText('test@example.com')).toBeTruthy();
    });

    test('the header names the person by the profile name, not the e-mail', async () => {
        const from = supabase.from as jest.Mock;
        const defaultFrom = from.getMockImplementation();
        from.mockImplementation((table: string) => {
            const chain: Record<string, jest.Mock> = {
                select: jest.fn(() => chain),
                eq: jest.fn(() => chain),
                maybeSingle: jest.fn(async () => ({ data: table === 'profiles' ? { full_name: 'Айбек Асанов' } : null, error: null })),
            };
            return chain;
        });
        try {
            renderWithProviders(<CabinetScreen />);
            expect(await screen.findByText('Айбек Асанов')).toBeTruthy();
            expect(screen.queryByText('test@example.com')).toBeNull();
        } finally {
            from.mockImplementation(defaultFrom);
        }
    });

    test('right after a sign-in a read that raced the session is asked again, never "user not found"', async () => {
        const sessionMissing = Object.assign(new Error('Auth session missing!'), { name: 'AuthSessionMissingError' });
        mockedSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: sessionMissing });
        const session = { user: { id: 'test-user-id' } } as never;

        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <NavigationSessionProvider value={{ session, hasSession: true }}>
                    <CabinetScreen />
                </NavigationSessionProvider>
            </QueryClientProvider>,
        );

        expect(await screen.findByText('test@example.com')).toBeTruthy();
        expect(screen.queryByText('Пользователь не найден')).toBeNull();
        // Asked again for the new session, once: no retry loop.
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(mockedSupabase.auth.getUser.mock.calls.length).toBeLessThanOrEqual(3);
    });

    test('stacks the hero through the 412dp mobile profile', () => {
        expect(shouldStackCabinetHeader(360)).toBe(true);
        expect(shouldStackCabinetHeader(412)).toBe(true);
        expect(shouldStackCabinetHeader(421)).toBe(false);
    });

    test('exposes localized semantic labels for booking tabs', async () => {
        renderWithProviders(<CabinetScreen />);

        expect(await screen.findByRole('tab', { name: 'Предстоящие записи' })).toBeTruthy();
        expect(await screen.findByRole('tab', { name: 'История записей' })).toBeTruthy();
    });

    test('offers sign-out recovery when the session has no user', async () => {
        mockedSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });

        renderWithProviders(<CabinetScreen />);

        expect(await screen.findByText('Пользователь не найден')).toBeTruthy();
        expect(await screen.findByText('Выйти и войти снова')).toBeTruthy();
    });

    test('a failed account read is an error with retry, not "user not found" (FE-08)', async () => {
        mockedSupabase.auth.getUser.mockResolvedValueOnce({
            data: { user: null },
            error: new Error('network unavailable'),
        });

        renderWithProviders(<CabinetScreen />);

        fireEvent.press(await screen.findByText('Повторить'));
        expect(await screen.findByText('Записей пока нет')).toBeTruthy();
        expect(screen.queryByText('Пользователь не найден')).toBeNull();
    });

    test('renders empty upcoming bookings state', async () => {
        renderWithProviders(<CabinetScreen />);

        expect(await screen.findByText('Записей пока нет')).toBeTruthy();
        expect(await screen.findByText('Выберите услугу и время — ближайший визит появится здесь.')).toBeTruthy();
    });

    test('renders bookings from API envelope', async () => {
        mockedApiRequest.mockResolvedValueOnce({
            ok: true,
            data: [
                {
                    id: 'booking-1',
                    start_at: `${UPCOMING_DAY}T14:00:00Z`,
                    end_at: `${UPCOMING_DAY}T14:30:00Z`,
                    status: 'confirmed',
                    service: {
                        name_ru: 'Adult Cut',
                    },
                    staff: {
                        full_name: 'Adakhan',
                    },
                    branch: {
                        name: 'Low Fade South',
                        address: 'Some street',
                    },
                    business: {
                        name: 'Low Fade',
                    },
                },
            ],
        } as never);

        renderWithProviders(<CabinetScreen />);

        expect(await screen.findAllByText('Adult Cut')).toHaveLength(2);
        // A row: time · salon (the time is never cut off; the master is on the details).
        expect(screen.getByText('20:00–20:30 · Low Fade')).toBeTruthy();
    });

    test('shows booking times in the business time zone (ARCH-11)', async () => {
        mockedApiRequest.mockResolvedValueOnce({
            ok: true,
            data: [
                {
                    id: 'booking-almaty',
                    start_at: `${UPCOMING_DAY}T14:00:00Z`,
                    end_at: `${UPCOMING_DAY}T14:30:00Z`,
                    status: 'confirmed',
                    service: { name_ru: 'Almaty Cut' },
                    staff: { full_name: 'Master' },
                    branch: { name: 'Almaty Branch', address: 'Some street' },
                    business: { name: 'Almaty Salon', slug: 'almaty-salon', tz: 'Asia/Almaty' },
                },
            ],
        } as never);

        renderWithProviders(<CabinetScreen />);

        // 14:00Z is 19:00 in Almaty (UTC+5); the Bishkek default would show 20:00.
        expect((await screen.findAllByText(/19:00–19:30/)).length).toBeGreaterThan(0);
        expect(screen.queryByText(/20:00/)).toBeNull();
    });

    test('renders bookings error state when network and cache are unavailable', async () => {
        mockedApiRequest.mockRejectedValueOnce(new Error('network unavailable'));

        renderWithProviders(<CabinetScreen />);

        expect(await screen.findAllByText('Не удалось загрузить записи')).toHaveLength(2);
        expect(await screen.findByText('Повторить')).toBeTruthy();
    });

    test('an HTTP 4xx answer is an error, not offline data', async () => {
        const mockedLoadOffline = loadOfflineBookings as jest.Mock;
        mockedLoadOffline.mockClear();
        mockedApiRequest.mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }));

        renderWithProviders(<CabinetScreen />);

        expect(await screen.findAllByText('Не удалось загрузить записи')).toHaveLength(2);
        expect(mockedLoadOffline).not.toHaveBeenCalled();
    });
});

