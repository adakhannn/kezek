import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { createTestQueryClient } from '../testQueryClient';
import BookingStep1Branch from '../../screens/booking/BookingStep1Branch';
import BookingStep2Service from '../../screens/booking/BookingStep2Service';
import BookingStep3Staff from '../../screens/booking/BookingStep3Staff';
import BookingStep5Time from '../../screens/booking/BookingStep5Time';
import BookingStep6Confirm from '../../screens/booking/BookingStep6Confirm';
import { BookingProvider, useBooking } from '../../contexts/BookingContext';
import { supabase } from '../../lib/supabase';

const mockNavigate = jest.fn();
const mockDispatch = jest.fn();
const mockReplace = jest.fn();
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({
        navigate: mockNavigate,
        dispatch: mockDispatch,
        replace: mockReplace,
        goBack: jest.fn(),
        setOptions: jest.fn(),
    }),
    useRoute: () => ({
        params: {
            slug: 'test-business-slug',
        },
    }),
}));

jest.mock('../../hooks/useBusinessWithBranches', () => ({
    useBusinessWithBranches: () => ({
        isLoading: false,
        data: {
            business: {
                id: 'test-business-id',
                name: 'Test Salon',
                slug: 'test-business-slug',
                review_avg: 4.8, review_count: 12,
            },
            branches: [
                {
                    id: 'branch-1',
                    name: 'Main Branch',
                    review_avg: 4.7, review_count: 12,
                },
            ],
        },
    }),
}));

// Where masters work on the booking days (step 3): nobody is away from the home branch.
jest.mock('../../lib/api', () => ({
    apiRequest: jest.fn(async () => ({ ok: true, data: [] })),
}));

let mockBookingSuccess: ((bookingId: string) => void) | undefined;
jest.mock('../../hooks/useConfirmBooking', () => ({
    useConfirmBooking: (options: { onSuccess?: (bookingId: string) => void }) => {
        mockBookingSuccess = options.onSuccess;
        return { createBooking: jest.fn(), isPending: false };
    },
}));

/** «Время» after the earlier steps chose business, branch and master. */
function TimeWithSelection() {
    const { setBusiness, setBranchId, setStaffId, bookingData } = useBooking();
    React.useEffect(() => {
        setBusiness({ id: 'test-business-id', name: 'Test Salon', slug: 'test-business-slug', tz: 'Asia/Bishkek' } as never);
        setBranchId('branch-1');
        setStaffId('staff-1');
    }, [setBusiness, setBranchId, setStaffId]);
    return bookingData.staffId === 'staff-1' ? <BookingStep5Time /> : null;
}

describe('Booking Navigation', () => {
    const renderWithProviders = (component: React.ReactElement) => {
        const queryClient = createTestQueryClient();

        return render(
            <QueryClientProvider client={queryClient}>
                <BookingProvider>{component}</BookingProvider>
            </QueryClientProvider>,
        );
    };

    test('renders booking step 1 branch screen', async () => {
        renderWithProviders(<BookingStep1Branch />);

        expect(await screen.findByText('Test Salon')).toBeTruthy();
        expect(await screen.findByText('Main Branch')).toBeTruthy();
    });

    test('renders booking step 2 service screen', async () => {
        renderWithProviders(<BookingStep2Service />);

        expect(await screen.findByText('Нет доступных услуг')).toBeTruthy();
    });

    test('renders booking step 3 staff screen', async () => {
        renderWithProviders(<BookingStep3Staff />);

        expect(await screen.findByText('Нет доступных мастеров')).toBeTruthy();
    });

    test('«Время» opens with the day strip, today first', async () => {
        renderWithProviders(<BookingStep5Time />);

        expect(await screen.findByLabelText(/^Сегодня, /)).toBeTruthy();
    });

    test('«Время» marks the days off of a complete schedule and does not let them be picked', async () => {
        const { apiRequest } = jest.requireMock('../../lib/api') as { apiRequest: jest.Mock };
        const today = new Date();
        const ymd = (offset: number) => {
            const day = new Date(today.getTime() + offset * 86_400_000);
            return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bishkek' }).format(day);
        };
        apiRequest.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/api/public/work-locations')
            ? { ok: true, availabilityComplete: true, data: [{ staff_id: 'staff-1', branch_id: 'branch-1', date_on: ymd(1) }] }
            : { ok: true, data: [] }));
        try {
            render(
                <QueryClientProvider client={createTestQueryClient()}>
                    <BookingProvider>
                        <TimeWithSelection />
                    </BookingProvider>
                </QueryClientProvider>,
            );
            await waitFor(() => expect(screen.getByTestId(`booking-day-${ymd(2)}`).props.accessibilityState)
                .toEqual(expect.objectContaining({ disabled: true })));
            expect(screen.getByTestId(`booking-day-${ymd(1)}`).props.accessibilityState).toEqual(expect.objectContaining({ disabled: false }));
            expect(screen.getByTestId(`booking-day-${ymd(2)}`).props.accessibilityLabel).toMatch(/нет свободного времени$/);
        } finally {
            apiRequest.mockImplementation(async () => ({ ok: true, data: [] }));
        }
    });

    test('«Время» without free times says so inline', async () => {
        renderWithProviders(<BookingStep5Time />);

        expect(await screen.findByText('На этот день мест нет')).toBeTruthy();
    });

    test('renders booking step 6 confirm screen', async () => {
        jest.mocked(supabase.auth.getSession).mockResolvedValueOnce({
            data: { session: { user: { id: 'user-1' } } },
            error: null,
        } as never);
        renderWithProviders(<BookingStep6Confirm />);

        expect(await screen.findByText('Тестовая услуга')).toBeTruthy();
        expect(await screen.findByText('Записаться')).toBeTruthy();
    });

    test('step 6 signed out asks to sign in instead of a guest form that the captcha would refuse (C1)', async () => {
        jest.mocked(supabase.auth.getSession).mockResolvedValueOnce({ data: { session: null }, error: null } as never);
        renderWithProviders(<BookingStep6Confirm />);

        expect(await screen.findByText('Войдите, чтобы записаться')).toBeTruthy();
        expect(screen.queryByText('Записаться как гость')).toBeNull();
        expect(screen.queryByText('Ваше имя')).toBeNull();
        expect(screen.queryByText('Записаться')).toBeNull();
        fireEvent.press(screen.getByText('Войти и записаться'));
        expect(mockNavigate).toHaveBeenCalledWith('Auth');
    });

    test('a created booking replaces the wizard with «Вы записаны»', async () => {
        jest.mocked(supabase.auth.getSession).mockResolvedValueOnce({
            data: { session: { user: { id: 'user-1' } } },
            error: null,
        } as never);
        renderWithProviders(<BookingStep6Confirm />);
        expect(await screen.findByText('Записаться')).toBeTruthy();

        act(() => mockBookingSuccess?.('booking-77'));
        expect(mockDispatch).toHaveBeenCalledTimes(1);
        expect(typeof mockDispatch.mock.calls[0][0]).toBe('function');
        // No push of the details over an emptied step 6.
        expect(mockNavigate).not.toHaveBeenCalledWith('BookingDetails', expect.anything());
    });
});
