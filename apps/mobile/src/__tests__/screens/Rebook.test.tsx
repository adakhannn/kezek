/**
 * «Записаться снова» (docs/REBOOK.md): the cabinet block from GET /api/mobile/rebook-candidates, the
 * preset the booking flow starts from, the steps it opens and the nearest free day search.
 */
import React, { useEffect } from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';

import { BookingProvider, useBooking } from '../../contexts/BookingContext';
import { apiRequest } from '../../lib/api';
import BookingStep1Branch, { presetServiceIds } from '../../screens/booking/BookingStep1Branch';
import { routesForRebook } from '../../screens/booking/bookingFlowNavigation';
import { findNearestSlotDay, rebookSearchDays, REBOOK_SEARCH_DAYS } from '../../screens/booking/useNearestSlotDay';
import type { BookingInitialData } from '../../screens/bookingFlow/useBookingScreenData';
import { RebookBlock } from '../../screens/cabinet/RebookBlock';
import { mapClientBookingListItemToBooking } from '../../screens/cabinet/types';
import { openRebook, rebookTargetForVisit, type RebookCandidate } from '../../screens/rebook/rebookApi';
import { createTestQueryClient } from '../testQueryClient';

// The real booking state, not the shared stub of jest.setup.
jest.unmock('../../contexts/BookingContext');

const mockNavigate = jest.fn();
const mockDispatch = jest.fn();
const mockParams: Record<string, unknown> = { slug: 'low-fade' };
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate, dispatch: mockDispatch }),
    useRoute: () => ({ params: mockParams }),
    CommonActions: { reset: (state: unknown) => ({ type: 'RESET', payload: state }) },
}));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));
jest.mock('../../lib/supabase', () => ({ supabase: { from: jest.fn(), rpc: jest.fn() } }));

const api = apiRequest as jest.MockedFunction<typeof apiRequest>;

const candidate = (id: string, action: RebookCandidate['action'], extra: Partial<RebookCandidate> = {}): RebookCandidate => ({
    booking_id: id,
    last_visit_at: '2026-11-20T05:00:00Z',
    action,
    business: { id: 'biz-1', slug: 'low-fade', name: 'Low Fade', tz: 'Asia/Bishkek' },
    branch: { id: 'br-2', name: 'Юг' },
    staff: { id: 'st-7', full_name: 'Айгуль' },
    staff_available: action === 'slots',
    services: [{ id: 'sv-1', name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut' }, { id: 'sv-2', name_ru: 'Борода' }],
    preset: { branch_id: 'br-2', staff_id: action === 'slots' ? 'st-7' : null, service_ids: ['sv-1', 'sv-2'] },
    ...extra,
});

beforeEach(() => {
    jest.clearAllMocks();
    for (const key of Object.keys(mockParams)) if (key !== 'slug') delete mockParams[key];
});

describe('the cabinet block', () => {
    function renderBlock() {
        return render(
            <QueryClientProvider client={createTestQueryClient()}>
                <RebookBlock userId="user-1" />
            </QueryClientProvider>,
        );
    }

    test('up to three combinations, each opening what its action says', async () => {
        api.mockResolvedValue({
            ok: true,
            data: {
                candidates: [
                    candidate('b-1', 'slots'),
                    candidate('b-2', 'choose_staff'),
                    candidate('b-3', 'business_page'),
                    candidate('b-4', 'slots'),
                ],
            },
        } as never);
        renderBlock();

        expect(await screen.findByTestId('rebook-block')).toBeTruthy();
        expect(screen.getByText('Записаться снова')).toBeTruthy();
        expect(api).toHaveBeenCalledWith('/api/mobile/rebook-candidates?limit=10');
        expect(screen.queryByTestId('rebook-candidate-b-4')).toBeNull();
        expect(screen.getAllByText('Стрижка + Борода')).toHaveLength(3);
        expect(screen.getByText('Айгуль • Юг')).toBeTruthy();
        expect(screen.getByText('Мастер больше не принимает онлайн — выберите другого')).toBeTruthy();
        expect(screen.getByText('Этой услуги больше нет — посмотрите другие на странице салона')).toBeTruthy();

        fireEvent.press(screen.getByTestId('rebook-open-b-1'));
        expect(mockNavigate).toHaveBeenLastCalledWith('Booking', {
            slug: 'low-fade', previewName: 'Low Fade', branch: 'br-2', staff: 'st-7', service: ['sv-1', 'sv-2'], rebook: '1',
        });
        fireEvent.press(screen.getByTestId('rebook-open-b-2'));
        expect(mockNavigate).toHaveBeenLastCalledWith('Booking', {
            slug: 'low-fade', previewName: 'Low Fade', branch: 'br-2', service: ['sv-1', 'sv-2'], rebook: '1',
        });
        fireEvent.press(screen.getByTestId('rebook-open-b-3'));
        expect(mockNavigate).toHaveBeenLastCalledWith('Business', { slug: 'low-fade', previewName: 'Low Fade' });
    });

    test('no completed visits or a failed read: no block (as the website)', async () => {
        api.mockResolvedValueOnce({ ok: true, data: { candidates: [] } } as never);
        const view = renderBlock();
        await waitFor(() => expect(screen.queryByTestId('rebook-block-loading')).toBeNull());
        expect(screen.queryByText('Записаться снова')).toBeNull();
        view.unmount();

        api.mockRejectedValueOnce(new Error('Network request failed'));
        renderBlock();
        await waitFor(() => expect(screen.queryByTestId('rebook-block-loading')).toBeNull());
        expect(screen.queryByText('Записаться снова')).toBeNull();
    });
});

describe('the booking flow preset', () => {
    const DATA: BookingInitialData = {
        business: { id: 'biz-1', name: 'Low Fade', slug: 'low-fade', review_avg: null, review_count: 0 },
        branches: [
            { id: 'br-1', name: 'Центр', address: null, review_avg: null, review_count: 0 },
            { id: 'br-2', name: 'Юг', address: null, review_avg: null, review_count: 0 },
        ],
    };

    function Harness() {
        const { bookingData, hydrateInitialData } = useBooking();
        useEffect(() => { hydrateInitialData(DATA as never); }, [hydrateInitialData]);
        return (
            <>
                <BookingStep1Branch initialData={DATA} />
                <Text testID="state">{JSON.stringify({
                    branchId: bookingData.branchId,
                    serviceIds: bookingData.serviceIds,
                    staffId: bookingData.staffId,
                    keep: bookingData.keepServiceIds,
                    rebook: bookingData.rebook,
                })}</Text>
            </>
        );
    }

    const state = () => JSON.parse(String(screen.getByTestId('state').props.children));
    const renderFlow = () => render(
        <QueryClientProvider client={createTestQueryClient()}>
            <BookingProvider><Harness /></BookingProvider>
        </QueryClientProvider>,
    );

    test('with a master: branch, services and master at once, then the time step with the nearest day search', async () => {
        Object.assign(mockParams, { branch: 'br-2', staff: 'st-7', service: ['sv-1', 'sv-2'], rebook: '1' });
        renderFlow();
        await waitFor(() => expect(state().branchId).toBe('br-2'));
        expect(state()).toEqual({
            branchId: 'br-2', serviceIds: ['sv-1', 'sv-2'], staffId: 'st-7', keep: ['sv-1', 'sv-2'],
            rebook: { staffNotice: false, searchDay: true },
        });
        expect(mockDispatch).toHaveBeenCalledTimes(1);
        const action = mockDispatch.mock.calls[0][0]({ routes: [{ name: 'Main', key: 'm' }, { name: 'Booking', key: 'b' }] });
        expect(action.payload.routes.map((route: { name: string }) => route.name)).toEqual([
            'Main', 'Booking', 'BookingStep2Service', 'BookingStep3Staff', 'BookingStep4Date', 'BookingStep5Time',
        ]);
    });

    test('without a master (the website link ?service=): the master step with the notice', async () => {
        Object.assign(mockParams, { branch: 'br-2', service: 'sv-1', rebook: '1' });
        renderFlow();
        await waitFor(() => expect(state().branchId).toBe('br-2'));
        expect(state()).toEqual(expect.objectContaining({ serviceIds: ['sv-1'], staffId: '', rebook: { staffNotice: true, searchDay: false } }));
        const action = mockDispatch.mock.calls[0][0]({ routes: [{ name: 'Booking', key: 'b' }] });
        expect(action.payload.routes.map((route: { name: string }) => route.name)).toEqual(['Booking', 'BookingStep2Service', 'BookingStep3Staff']);
    });

    test('another branch chosen afterwards ends the preset', async () => {
        Object.assign(mockParams, { branch: 'br-2', staff: 'st-7', service: 'sv-1', rebook: '1' });
        renderFlow();
        await waitFor(() => expect(state().branchId).toBe('br-2'));
        fireEvent.press(screen.getByTestId('booking-branch-br-1'));
        await waitFor(() => expect(state().branchId).toBe('br-1'));
        expect(state()).toEqual(expect.objectContaining({ serviceIds: [], keep: [], rebook: null }));
    });

    test('the nearest day becomes the selected date once', () => {
        const wrapper = ({ children }: { children: React.ReactNode }) => <BookingProvider>{children}</BookingProvider>;
        const { result } = renderHook(() => useBooking(), { wrapper });
        act(() => result.current.applyRebookPreset({ branchId: 'br-2', serviceIds: ['sv-1', 'sv-1'], staffId: 'st-7' }));
        expect(result.current.bookingData.serviceIds).toEqual(['sv-1']);
        act(() => result.current.setRebookNearestDay('2026-12-07'));
        expect(result.current.bookingData.selectedDate).toBe('2026-12-07');
        expect(result.current.bookingData.rebook).toEqual({ staffNotice: false, searchDay: false, nearestDay: '2026-12-07' });
        act(() => result.current.setRebookNearestDay(null));
        expect(result.current.bookingData.selectedDate).toBe('2026-12-07');
    });
});

describe('helpers', () => {
    test('presetServiceIds: one, several or none, without repeats', () => {
        expect(presetServiceIds('a')).toEqual(['a']);
        expect(presetServiceIds(['a', 'b', 'a', ''])).toEqual(['a', 'b']);
        expect(presetServiceIds(undefined)).toEqual([]);
    });

    test('routesForRebook replaces steps already open', () => {
        const { routes, index } = routesForRebook(
            [{ name: 'Main' }, { name: 'Booking' }, { name: 'BookingStep2Service' }, { name: 'BookingStep6Confirm' }],
            'staff',
        );
        expect(routes.map((route) => route.name)).toEqual(['Main', 'Booking', 'BookingStep2Service', 'BookingStep3Staff']);
        expect(index).toBe(3);
    });

    test('the nearest day: 14 days from today, the first one with time, a failed day skipped', async () => {
        const days = rebookSearchDays('2026-12-30');
        expect(days).toHaveLength(REBOOK_SEARCH_DAYS);
        expect(days[0]).toBe('2026-12-30');
        expect(days[2]).toBe('2027-01-01');

        const probe = jest.fn(async (day: string) => {
            if (day === '2027-01-01') throw new Error('rpc failed');
            return day === '2027-01-03' || day === '2027-01-08';
        });
        await expect(findNearestSlotDay(days, probe)).resolves.toBe('2027-01-03');
        await expect(findNearestSlotDay(days, async () => false)).resolves.toBeNull();
    });

    test('a visit: its own rebook field decides; an older server falls back to the candidates', () => {
        const business = { name: 'Low Fade', slug: 'low-fade' };
        const preset = { branch_id: 'br-2', staff_id: null, service_ids: ['sv-1'] };
        const candidates = [candidate('b-1', 'slots')];

        expect(rebookTargetForVisit({ id: 'b-1', status: 'paid', business, rebook: { action: 'choose_staff', preset } }, candidates))
            .toEqual({ action: 'choose_staff', preset, business: { slug: 'low-fade', name: 'Low Fade' } });
        expect(rebookTargetForVisit({ id: 'b-1', status: 'paid', business, rebook: null }, candidates)).toBeNull();
        expect(rebookTargetForVisit({ id: 'b-1', status: 'paid', business }, candidates)).toBe(candidates[0]);
        expect(rebookTargetForVisit({ id: 'b-2', status: 'paid', business }, candidates)).toBeNull();
        expect(rebookTargetForVisit({ id: 'b-1', status: 'confirmed', business }, candidates)).toBeNull();

        // A business page preset has no branch: the business opens.
        const navigation = { navigate: jest.fn() };
        openRebook(navigation, { action: 'business_page', preset: { branch_id: null, staff_id: null, service_ids: [] }, business: { slug: 'low-fade', name: 'Low Fade' } });
        expect(navigation.navigate).toHaveBeenCalledWith('Business', { slug: 'low-fade', previewName: 'Low Fade' });
    });

    test('the cabinet list keeps the field and the slug; an older server has no field', () => {
        const row = {
            id: 'b-1', start_at: '2026-11-20T05:00:00Z', end_at: '2026-11-20T06:00:00Z', status: 'paid' as const,
            service: null, staff: null, branch: null, business: { name: 'Low Fade', slug: 'low-fade' },
        };
        const rebook = { action: 'slots' as const, preset: { branch_id: 'br-2', staff_id: 'st-7', service_ids: ['sv-1'] } };
        expect(mapClientBookingListItemToBooking({ ...row, rebook })).toEqual(expect.objectContaining({ rebook, business: expect.objectContaining({ slug: 'low-fade' }) }));
        expect(mapClientBookingListItemToBooking({ ...row, rebook: null }).rebook).toBeNull();
        expect('rebook' in mapClientBookingListItemToBooking(row)).toBe(false);
    });

    test('openRebook: a candidate without services opens the business page', () => {
        const navigation = { navigate: jest.fn() };
        openRebook(navigation, candidate('b-9', 'slots', { preset: { branch_id: 'br-2', staff_id: 'st-7', service_ids: [] } }));
        expect(navigation.navigate).toHaveBeenCalledWith('Business', { slug: 'low-fade', previewName: 'Low Fade' });
    });
});
