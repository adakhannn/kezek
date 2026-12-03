import React, { useEffect } from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { BookingProvider, useBooking } from '../../contexts/BookingContext';
import BookingStep1Branch from '../../screens/booking/BookingStep1Branch';
import type { BookingInitialData } from '../../screens/bookingFlow/useBookingScreenData';
import { createTestQueryClient } from '../testQueryClient';

// The real booking state, not the shared stub of jest.setup.
jest.unmock('../../contexts/BookingContext');

const mockParams: { slug: string; branch?: string; staff?: string } = { slug: 'low-fade' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));
jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));

const DATA: BookingInitialData = {
    business: { id: 'biz-1', name: 'Low Fade', slug: 'low-fade', review_avg: null, review_count: 0 },
    branches: [
        { id: 'br-1', name: 'Центр', address: null, review_avg: null, review_count: 0 },
        { id: 'br-2', name: 'Юг', address: null, review_avg: null, review_count: 0 },
    ],
};

/** What BookingScreen does: hydrate the flow with the loaded business, then show step 1. */
function Harness() {
    const { bookingData, hydrateInitialData } = useBooking();
    useEffect(() => { hydrateInitialData(DATA as never); }, [hydrateInitialData]);
    return (
        <>
            <BookingStep1Branch initialData={DATA} />
            <Text testID="chosen-staff">{bookingData.staffId}</Text>
        </>
    );
}

function renderStep() {
    return render(
        <QueryClientProvider client={createTestQueryClient()}>
            <BookingProvider><Harness /></BookingProvider>
        </QueryClientProvider>,
    );
}

const isSelected = (id: string) => !!screen.getByTestId(`booking-branch-${id}`).props.accessibilityState?.selected;

describe('booking with a branch chosen before the flow (map card, ?branch= link)', () => {
    afterEach(() => { delete mockParams.branch; delete mockParams.staff; });

    test('the branch from the route is selected once loaded; the client can still change it', async () => {
        mockParams.branch = 'br-2';
        renderStep();
        await waitFor(() => expect(isSelected('br-2')).toBe(true));
        expect(isSelected('br-1')).toBe(false);

        fireEvent.press(screen.getByTestId('booking-branch-br-1'));
        await waitFor(() => expect(isSelected('br-1')).toBe(true));
        expect(isSelected('br-2')).toBe(false);
    });

    test('an unknown branch selects nothing', async () => {
        mockParams.branch = 'gone';
        renderStep();
        await screen.findByTestId('booking-branch-br-1');
        expect(isSelected('br-1')).toBe(false);
        expect(isSelected('br-2')).toBe(false);
    });

    test('«Лучшие мастера» → «Записаться»: the master is kept after the branch is chosen (?staff=)', async () => {
        mockParams.branch = 'br-2';
        mockParams.staff = 'st-7';
        renderStep();
        await waitFor(() => expect(isSelected('br-2')).toBe(true));
        expect(screen.getByTestId('chosen-staff').props.children).toBe('st-7');

        // Another branch is the client's choice and clears the master, as the website.
        fireEvent.press(screen.getByTestId('booking-branch-br-1'));
        await waitFor(() => expect(isSelected('br-1')).toBe(true));
        expect(screen.getByTestId('chosen-staff').props.children).toBe('');
    });
});
