/**
 * B4: a failed load in the booking flow is an error with a retry, never "not found" or an empty list —
 * the flow entry (the salon read) and the services / masters reads of «Время».
 */
import React from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';

import { BookingProvider } from '../../contexts/BookingContext';
import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import BookingScreen from '../../screens/BookingScreen';
import { useBookingStep2Services } from '../../screens/booking/useBookingStep2Services';
import { useBookingStep3Staff } from '../../screens/booking/useBookingStep3Staff';
import { createTestQueryClient } from '../testQueryClient';

jest.unmock('../../contexts/BookingContext');
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn(), replace: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }),
    useRoute: () => ({ params: { slug: 'test-business-slug', service: 'sv-1' } }),
}));
jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

const mockApiRequest = jest.mocked(apiRequest);

function wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={createTestQueryClient()}>{children}</QueryClientProvider>;
}

/** A supabase query chain that answers `result` whatever filters are applied. */
function chain(result: unknown) {
    const query: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'in', 'order', 'gte', 'lt']) query[name] = jest.fn(() => query);
    query.single = jest.fn(() => Promise.resolve(result));
    query.maybeSingle = jest.fn(() => Promise.resolve(result));
    query.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject);
    return query;
}

const networkFailure = { data: null, error: { message: 'Network request failed' } };
const BOOKING_DATA = { business: { id: 'biz-1', tz: 'Asia/Bishkek' }, branchId: 'branch-1', serviceIds: ['sv-1'] } as never;

afterEach(() => {
    jest.mocked(supabase.from).mockReset();
    mockApiRequest.mockReset();
});

describe('the flow entry: the salon', () => {
    function renderEntry() {
        return render(wrapper({ children: <BookingProvider><BookingScreen /></BookingProvider> }));
    }

    test('a network failure offers a retry instead of "Business not found"', async () => {
        jest.mocked(supabase.from).mockImplementation(() => chain(networkFailure) as never);
        renderEntry();

        expect(await screen.findByText('Не удалось загрузить страницу')).toBeTruthy();
        expect(screen.queryByText('Заведение не найдено')).toBeNull();
        const reads = jest.mocked(supabase.from).mock.calls.length;
        fireEvent.press(screen.getByText('Повторить'));
        await waitFor(() => expect(jest.mocked(supabase.from).mock.calls.length).toBeGreaterThan(reads));
    });

    test('a business that does not exist is still "not found"', async () => {
        jest.mocked(supabase.from).mockImplementation(() => chain({ data: null, error: { code: 'PGRST116', message: 'no rows' } }) as never);
        renderEntry();

        expect(await screen.findByText('Заведение не найдено')).toBeTruthy();
        expect(screen.queryByText('Повторить')).toBeNull();
    });
});

describe('«Время»: services and masters', () => {
    test('services that failed to load are an error, not "no services"', async () => {
        jest.mocked(supabase.from).mockImplementation(() => chain(networkFailure) as never);
        const { result } = renderHook(
            () => useBookingStep2Services({ bookingData: BOOKING_DATA, setServices: jest.fn(), setServiceId: jest.fn() }),
            { wrapper },
        );
        await waitFor(() => expect(result.current.hasError).toBe(true));
        expect(result.current.servicesData).toBeUndefined();
    });

    test('masters that failed to load are an error, and retry loads them', async () => {
        jest.mocked(supabase.from).mockImplementation(() => chain(networkFailure) as never);
        mockApiRequest.mockResolvedValue({ ok: true, data: [] });
        const setStaff = jest.fn();
        const { result } = renderHook(
            () => useBookingStep3Staff({ bookingData: BOOKING_DATA, setStaff, setStaffId: jest.fn() }),
            { wrapper },
        );
        await waitFor(() => expect(result.current.hasError).toBe(true));
        expect(result.current.staffData).toBeUndefined();

        jest.mocked(supabase.from).mockImplementation(((table: string) =>
            chain(
                table === 'staff'
                    ? {
                          data: [{ id: 'staff-2', full_name: 'Айгерим', branch_id: 'branch-1', review_avg: null, review_count: 0, avatar_url: null }],
                          error: null,
                      }
                    : { data: [], error: null },
            )) as never);
        result.current.retry();

        await waitFor(() => expect(result.current.hasError).toBe(false));
        expect(result.current.isLoading).toBe(false);
        expect(setStaff).toHaveBeenCalled();
    });

    test('a failed work-location request is an error too', async () => {
        jest.mocked(supabase.from).mockImplementation(() => chain({ data: [], error: null }) as never);
        mockApiRequest.mockRejectedValue(new Error('Network request failed'));
        const { result } = renderHook(
            () => useBookingStep3Staff({ bookingData: BOOKING_DATA, setStaff: jest.fn(), setStaffId: jest.fn() }),
            { wrapper },
        );
        await waitFor(() => expect(result.current.hasError).toBe(true));
    });
});
