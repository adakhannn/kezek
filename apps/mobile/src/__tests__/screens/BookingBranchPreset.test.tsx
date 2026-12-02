import React, { useEffect } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { BookingProvider, useBooking } from '../../contexts/BookingContext';
import BookingStep1Branch from '../../screens/booking/BookingStep1Branch';
import type { BookingInitialData } from '../../screens/bookingFlow/useBookingScreenData';
import { createTestQueryClient } from '../testQueryClient';

// The real booking state, not the shared stub of jest.setup.
jest.unmock('../../contexts/BookingContext');

const mockParams: { slug: string; branch?: string } = { slug: 'low-fade' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));
jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn() } }));

const DATA: BookingInitialData = {
    business: { id: 'biz-1', name: 'Low Fade', slug: 'low-fade', rating_score: null },
    branches: [
        { id: 'br-1', name: 'Центр', address: null, rating_score: null },
        { id: 'br-2', name: 'Юг', address: null, rating_score: null },
    ],
};

/** What BookingScreen does: hydrate the flow with the loaded business, then show step 1. */
function Harness() {
    const { hydrateInitialData } = useBooking();
    useEffect(() => { hydrateInitialData(DATA as never); }, [hydrateInitialData]);
    return <BookingStep1Branch initialData={DATA} />;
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
    afterEach(() => { delete mockParams.branch; });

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
});
