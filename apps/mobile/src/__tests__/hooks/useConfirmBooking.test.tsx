import React from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';

import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { useConfirmBooking } from '../../hooks/useConfirmBooking';
import { createTestQueryClient } from '../testQueryClient';
import * as SecureStore from 'expo-secure-store';

jest.mock('../../lib/api', () => ({
    apiRequest: jest.fn(),
}));

const mockApiRequest = apiRequest as jest.MockedFunction<typeof apiRequest>;

function createWrapper() {
    const queryClient = createTestQueryClient();

    return function Wrapper({ children }: { children: React.ReactNode }) {
        return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
    };
}

const params = {
    biz_id: 'biz-1',
    branch_id: 'branch-1',
    service_id: 'service-1',
    staff_id: 'staff-1',
    start_at: '2026-06-02T13:00:00+06:00',
};

describe('useConfirmBooking', () => {
    beforeEach(() => {
        mockApiRequest.mockReset();
        const store = new Map<string, string>();
        jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => store.get(key) ?? null);
        jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { store.set(key, value); });
        jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { store.delete(key); });
        signInAs('user-1');
    });

    function signInAs(userId: string | null) {
        jest.mocked(supabase.auth.getSession).mockResolvedValue({
            data: { session: userId ? ({ user: { id: userId } } as never) : null },
            error: null,
        } as never);
    }

    test('another account on the device retries the same slot under its own request identity', async () => {
        mockApiRequest.mockRejectedValueOnce(new Error('Network response lost'));
        mockApiRequest.mockResolvedValueOnce({ data: { booking_id: 'b-2', confirmed: true } });
        const { result } = renderHook(() => useConfirmBooking(), { wrapper: createWrapper() });
        await act(async () => {
            await expect(result.current.createBookingAsync(params)).rejects.toThrow('Network response lost');
        });
        signInAs('user-2');
        await act(async () => {
            await result.current.createBookingAsync(params);
        });
        const keyOf = (call: number) => (mockApiRequest.mock.calls[call][1]?.headers as Record<string, string>)['Idempotency-Key'];
        expect(keyOf(1)).not.toBe(keyOf(0));
    });

    test('a wish typed after a lost answer goes with the same request', async () => {
        mockApiRequest.mockRejectedValueOnce(new Error('Network response lost'));
        mockApiRequest.mockResolvedValueOnce({ data: { booking_id: 'b-1', confirmed: true } });
        const { result } = renderHook(() => useConfirmBooking(), { wrapper: createWrapper() });
        await act(async () => {
            await expect(result.current.createBookingAsync(params)).rejects.toThrow('Network response lost');
            await result.current.createBookingAsync({ ...params, client_note: 'Длинные волосы' });
        });
        const [first, second] = mockApiRequest.mock.calls.map(([, init]) => init);
        expect((second?.headers as Record<string, string>)['Idempotency-Key']).toBe((first?.headers as Record<string, string>)['Idempotency-Key']);
        expect(JSON.parse(String(second?.body))).toEqual({ ...params, client_note: 'Длинные волосы' });
    });

    test('without a signed-in user nothing is sent', async () => {
        signInAs(null);
        const { result } = renderHook(() => useConfirmBooking(), { wrapper: createWrapper() });
        await act(async () => {
            await expect(result.current.createBookingAsync(params)).rejects.toThrow();
        });
        expect(mockApiRequest).not.toHaveBeenCalled();
    });

    test('extracts booking id from standard quick-hold API envelope', async () => {
        const onSuccess = jest.fn();
        mockApiRequest.mockResolvedValueOnce({
            ok: true,
            data: {
                booking_id: 'booking-123',
                confirmed: true,
            },
        });

        const { result } = renderHook(() => useConfirmBooking({ onSuccess }), {
            wrapper: createWrapper(),
        });

        await act(async () => {
            await result.current.createBookingAsync(params);
        });

        expect(onSuccess).toHaveBeenCalledWith('booking-123', undefined);
    });

    test('«Любой мастер»: the answer names who got the client; the list naming another master meanwhile is the same request', async () => {
        const onSuccess = jest.fn();
        mockApiRequest.mockRejectedValueOnce(new Error('Network response lost'));
        mockApiRequest.mockRejectedValueOnce(new Error('Network response lost'));
        mockApiRequest.mockResolvedValueOnce({ data: { booking_id: 'b-1', confirmed: true, staff_id: 'staff-3' } });
        const { result } = renderHook(() => useConfirmBooking({ onSuccess }), { wrapper: createWrapper() });
        await act(async () => {
            await expect(result.current.createBookingAsync({ ...params, any_staff: true })).rejects.toThrow('Network response lost');
            // A master the client chose is another request.
            await expect(result.current.createBookingAsync({ ...params, staff_id: 'staff-2' })).rejects.toThrow('Network response lost');
            await result.current.createBookingAsync({ ...params, staff_id: 'staff-2', any_staff: true });
        });
        const keyOf = (call: number) => (mockApiRequest.mock.calls[call][1]?.headers as Record<string, string>)['Idempotency-Key'];
        expect(keyOf(1)).not.toBe(keyOf(0));
        expect(keyOf(2)).toBe(keyOf(0));
        expect(JSON.parse(String(mockApiRequest.mock.calls[2][1]?.body))).toEqual({ ...params, staff_id: 'staff-2', any_staff: true });
        expect(onSuccess.mock.calls).toEqual([['b-1', 'staff-3']]);
    });

    test('a created booking refreshes the booking lists and the slots at once (MOB-04)', async () => {
        const queryClient = createTestQueryClient();
        const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
        mockApiRequest.mockResolvedValueOnce({ ok: true, data: { booking_id: 'booking-9', confirmed: true } });

        const { result } = renderHook(() => useConfirmBooking(), {
            wrapper: ({ children }: { children: React.ReactNode }) => (
                <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
            ),
        });
        await act(async () => {
            await result.current.createBookingAsync(params);
        });

        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['bookings'] });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['slots'] });
        // Home «Следующий визит» too (audit M1).
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['home-bookings'] });
    });

    test('fails instead of navigating when quick-hold response has no booking id', async () => {
        const onSuccess = jest.fn();
        const onError = jest.fn();
        mockApiRequest.mockResolvedValueOnce({
            ok: true,
            data: {},
        });

        const { result } = renderHook(() => useConfirmBooking({ onSuccess, onError }), {
            wrapper: createWrapper(),
        });

        await act(async () => {
            await expect(result.current.createBookingAsync(params)).rejects.toThrow(
                'Ответ от сервера не пришёл. Проверьте интернет и попробуйте ещё раз: второй записи не будет.',
            );
        });

        await waitFor(() => expect(onError).toHaveBeenCalled());
        expect(onSuccess).not.toHaveBeenCalled();
    });

    test('manual retry after a lost response reuses the persisted request identity', async () => {
        mockApiRequest.mockRejectedValueOnce(new Error('Network response lost'));
        mockApiRequest.mockResolvedValueOnce({ data: { booking_id: 'same-booking', confirmed: true } });
        const { result } = renderHook(() => useConfirmBooking(), { wrapper: createWrapper() });
        await act(async () => {
            await expect(result.current.createBookingAsync(params)).rejects.toThrow('Network response lost');
            await expect(result.current.createBookingAsync(params)).resolves.toMatchObject({ booking_id: 'same-booking' });
        });
        const first = mockApiRequest.mock.calls[0][1]?.headers;
        expect(first).toHaveProperty('Idempotency-Key');
        expect(mockApiRequest.mock.calls[1][1]?.headers).toEqual(first);
    });

    test('the same visit sent again with the number is the same request; the profile is read anew', async () => {
        const queryClient = createTestQueryClient();
        const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
        mockApiRequest.mockRejectedValueOnce(new Error('client_phone_required'));
        mockApiRequest.mockResolvedValueOnce({ data: { booking_id: 'b-1', confirmed: true } });
        const { result } = renderHook(() => useConfirmBooking(), {
            wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
        });
        await act(async () => {
            await expect(result.current.createBookingAsync(params)).rejects.toThrow('client_phone_required');
            await result.current.createBookingAsync({ ...params, client_phone: '+996555123456' });
        });
        const [refused, booked] = mockApiRequest.mock.calls.map(([, init]) => init);
        expect(booked?.headers).toEqual(refused?.headers);
        expect(JSON.parse(String(booked?.body))).toEqual({ ...params, client_phone: '+996555123456' });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['profile'] });
    });

    test('an unconfirmed response cannot report booking success', async () => {
        const onSuccess = jest.fn();
        mockApiRequest.mockResolvedValueOnce({ data: { booking_id: 'hold-only', confirmed: false } });
        const { result } = renderHook(() => useConfirmBooking({ onSuccess }), { wrapper: createWrapper() });
        await act(async () => {
            await expect(result.current.createBookingAsync(params)).rejects.toThrow();
        });
        expect(onSuccess).not.toHaveBeenCalled();
    });
});
