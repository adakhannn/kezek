/**
 * A2 client design (docs/design/CLIENT_DESIGN_DIRECTION.md §4.4, D1): the booking flow frame (ribbon
 * progress, one way back, context line), single-choice steps that move on by themselves, the service
 * summary, «Время» with the day strip and grouped slots, «Проверка» with «Изменить», «Вы записаны»
 * and the exit dialog. Nothing here creates a booking: the create call is a mock.
 */
import React, { useEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';

import BookingCancelButton, { hasBookingChoices } from '../../components/BookingCancelButton';
import { BookingProvider, useBooking } from '../../contexts/BookingContext';
import BookingDoneScreen from '../../screens/booking/BookingDoneScreen';
import BookingStep1Branch from '../../screens/booking/BookingStep1Branch';
import BookingStep2Service from '../../screens/booking/BookingStep2Service';
import BookingStep3Staff from '../../screens/booking/BookingStep3Staff';
import BookingStep5Time, { groupSlotsByPartOfDay } from '../../screens/booking/BookingStep5Time';
import BookingStep6Confirm from '../../screens/booking/BookingStep6Confirm';
import { createTestQueryClient } from '../testQueryClient';

// The real booking state, not the shared stub of jest.setup.
jest.unmock('../../contexts/BookingContext');

const mockNav = {
    navigate: jest.fn(),
    replace: jest.fn(),
    popTo: jest.fn(),
    dispatch: jest.fn(),
    reset: jest.fn(),
    goBack: jest.fn(),
    setOptions: jest.fn(),
};
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNav,
    useRoute: () => ({ params: mockParams }),
    CommonActions: { reset: (state: unknown) => ({ type: 'RESET', payload: state }) },
}));
const mockConfirm = jest.fn(async (_options: unknown) => true);
jest.mock('../../contexts/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mockConfirm }) }));
jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));
jest.mock('../../lib/api', () => ({ apiRequest: jest.fn(async () => ({ data: { id: 'bk-1', status: 'hold' } })) }));
jest.mock('../../screens/queue/WalkInQueueEntry', () => () => null);
jest.mock('../../hooks/useStaffRankingBadges', () => ({ useStaffRankingBadges: () => ({}) }));

const SERVICES = [
    { id: 'sv-1', name_ru: 'Стрижка', duration_min: 60, price_from: 400, price_to: null, branch_id: 'br-1' },
    { id: 'sv-2', name_ru: 'Борода', duration_min: 30, price_from: 200, price_to: null, branch_id: 'br-1' },
];
jest.mock('../../screens/booking/useBookingStep2Services', () => ({
    useBookingStep2Services: ({ setServices }: { setServices: (services: unknown[]) => void }) => {
        const { useEffect: effect } = jest.requireActual('react');
        effect(() => setServices(SERVICES), [setServices]);
        return { servicesData: SERVICES, salonSide: null, showAudienceSwitch: false, isLoading: false, hasError: false, isRetrying: false, retry: jest.fn() };
    },
}));
const STAFF = [{ id: 'st-1', full_name: 'Айгуль', branch_id: 'br-1', avatar_url: null, review_avg: null, review_count: 0 }];
jest.mock('../../screens/booking/useBookingStep3Staff', () => ({
    useBookingStep3Staff: ({ setStaff }: { setStaff: (staff: unknown[]) => void }) => {
        const { useEffect: effect } = jest.requireActual('react');
        effect(() => setStaff(STAFF), [setStaff]);
        return { staffData: STAFF, isLoading: false, hasError: false, isRetrying: false, retry: jest.fn() };
    },
}));
let mockSlots: { staff_id: string; branch_id: string; start_at: string; end_at: string }[] = [];
jest.mock('../../screens/booking/useBookingStep5Slots', () => ({
    useBookingStep5Slots: () => ({
        slots: mockSlots, domainErrorMessage: null, isLoading: false, refetch: jest.fn(), showOfflineBanner: false,
        hasMore: false, loadMore: jest.fn(), loadingMore: false, loadMoreFailed: false, worksElsewhere: false,
    }),
}));
jest.mock('../../screens/booking/useBookingWorkLocations', () => ({ useBookingWorkLocationsAnswer: () => ({ data: undefined, isLoading: false }) }));
jest.mock('../../screens/booking/useClientDayBookings', () => ({ useClientDayBookings: () => ({ data: 0, isError: false, refetch: jest.fn(), isFetching: false }) }));
jest.mock('../../screens/booking/useBookingSessionUser', () => ({ useBookingSessionUser: () => ({ userId: 'user-1', ready: true }) }));
jest.mock('../../screens/booking/useNearestSlotDay', () => ({ useNearestSlotDay: () => 'idle' }));
let mockCreateSuccess: ((id: string) => void) | undefined;
const mockCreate = jest.fn();
jest.mock('../../hooks/useConfirmBooking', () => ({
    useConfirmBooking: (options: { onSuccess?: (id: string) => void }) => {
        mockCreateSuccess = options.onSuccess;
        return { createBooking: mockCreate, isPending: false };
    },
}));

const BUSINESS = { id: 'biz-1', name: 'Low Fade', slug: 'low-fade', tz: 'Asia/Bishkek', review_avg: null, review_count: 0 };
const TWO_BRANCHES = [
    { id: 'br-1', name: 'Центр', address: 'Кыргызстан, Ош, улица Ленина, 12', review_avg: null, review_count: 0 },
    { id: 'br-2', name: 'Юг', address: null, review_avg: null, review_count: 0 },
];

const INITIAL = { business: BUSINESS, branches: TWO_BRANCHES } as never;

type Seed = { branches?: typeof TWO_BRANCHES; branchId?: string; serviceIds?: string[]; staffId?: string; date?: string; slot?: (typeof mockSlots)[number] };

/** The real booking state seeded as the earlier steps would leave it, then the step under test. */
function Seeded({ seed, children }: { seed: Seed; children: React.ReactNode }) {
    const booking = useBooking();
    const [ready, setReady] = useState(false);
    useEffect(() => {
        booking.hydrateInitialData({ business: BUSINESS, branches: seed.branches ?? TWO_BRANCHES } as never);
        if (seed.branchId) booking.setBranchId(seed.branchId);
        booking.setServices(SERVICES as never);
        booking.setStaff(STAFF as never);
        seed.serviceIds?.forEach(booking.toggleServiceId);
        if (seed.staffId) booking.setStaffId(seed.staffId);
        if (seed.date) booking.setSelectedDate(seed.date);
        if (seed.slot) booking.setSelectedSlot(seed.slot);
        setReady(true);
        // Seeded once.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return ready ? <>{children}</> : null;
}

function renderStep(step: React.ReactElement, seed: Seed = {}) {
    return render(
        <QueryClientProvider client={createTestQueryClient()}>
            <BookingProvider>
                <Seeded seed={seed}>{step}</Seeded>
            </BookingProvider>
        </QueryClientProvider>,
    );
}

const SLOT_MORNING = { staff_id: 'st-1', branch_id: 'br-1', start_at: '2026-12-09T04:00:00Z', end_at: '2026-12-09T05:00:00Z' }; // 10:00 Bishkek
const SLOT_EVENING = { staff_id: 'st-1', branch_id: 'br-1', start_at: '2026-12-09T12:00:00Z', end_at: '2026-12-09T13:00:00Z' }; // 18:00

beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockSlots = [];
});

describe('the frame of a step', () => {
    test('ribbon progress «Шаг 2 из 3: Время», the salon · branch line, no footer «Назад»', async () => {
        renderStep(<BookingStep5Time />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1' });
        expect(await screen.findByLabelText('Шаг 2 из 3: Время')).toBeTruthy();
        expect(screen.getByTestId('booking-context')).toBeTruthy();
        expect(screen.getByText(/Low Fade/)).toBeTruthy();
        expect(screen.getByText(' · Центр')).toBeTruthy();
        expect(screen.queryByText('Назад')).toBeNull();
    });

    test('one branch: «Проверка» is 3 of 3 and the context line has no branch', async () => {
        renderStep(<BookingStep6Confirm />, { branches: [TWO_BRANCHES[0]], branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1', date: '2026-12-09', slot: SLOT_MORNING });
        expect(await screen.findByLabelText('Шаг 3 из 3: Проверка')).toBeTruthy();
        expect(screen.queryByText(' · Центр')).toBeNull();
    });
});

describe('«Филиал»', () => {
    test('a tap selects the branch and moves on to «Услуга» after 180 ms', async () => {
        jest.useFakeTimers();
        try {
            mockParams = { slug: 'low-fade' };
            renderStep(<BookingStep1Branch initialData={INITIAL} />);
            fireEvent.press(await screen.findByTestId('booking-branch-br-2'));
            expect(screen.getByTestId('booking-branch-br-2').props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
            expect(mockNav.navigate).not.toHaveBeenCalledWith('BookingStep2Service');
            act(() => { jest.advanceTimersByTime(180); });
            expect(mockNav.navigate).toHaveBeenCalledWith('BookingStep2Service');
            expect(Haptics.selectionAsync).toHaveBeenCalled();
            // The short address, not the geocoder string.
            expect(screen.getByText('улица Ленина, 12')).toBeTruthy();
        } finally {
            jest.useRealTimers();
        }
    });

    test('one branch: the step is replaced by «Услуга»; a service from the salon page is preselected', async () => {
        mockParams = { slug: 'low-fade', branch: 'br-1', service: 'sv-2' };
        let state: ReturnType<typeof useBooking>['bookingData'] | null = null;
        function Probe() {
            state = useBooking().bookingData;
            return null;
        }
        renderStep(<><BookingStep1Branch initialData={{ business: BUSINESS, branches: [TWO_BRANCHES[0]] } as never} /><Probe /></>, { branches: [TWO_BRANCHES[0]] });
        await waitFor(() => expect(mockNav.replace).toHaveBeenCalledWith('BookingStep2Service'));
        expect(state!.serviceIds).toEqual(['sv-2']);
        expect(state!.branchId).toBe('br-1');
    });

    test('a preset branch among several moves on and stays under «Услуга» to change it', async () => {
        mockParams = { slug: 'low-fade', branch: 'br-2' };
        renderStep(<BookingStep1Branch initialData={INITIAL} />);
        await waitFor(() => expect(mockNav.navigate).toHaveBeenCalledWith('BookingStep2Service'));
        expect(mockNav.replace).not.toHaveBeenCalled();
    });
});

describe('«Услуга»', () => {
    test('the footer sums up the choice: «2 услуги · 90 мин · 600 сом»', async () => {
        renderStep(<BookingStep2Service />, { branchId: 'br-1' });
        fireEvent.press(await screen.findByTestId('booking-service-sv-1'));
        fireEvent.press(screen.getByTestId('booking-service-sv-2'));
        expect(screen.getByTestId('booking-service-summary').props.children).toBe('2 услуги · 90 мин · 600 сом');
        fireEvent.press(screen.getByTestId('booking-next'));
        expect(mockNav.navigate).toHaveBeenCalledWith('BookingStep3Staff', undefined);
    });

    test('a master chosen before the flow: «Мастер» is asked to move straight on', async () => {
        renderStep(<BookingStep2Service />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1' });
        fireEvent.press(await screen.findByTestId('booking-next'));
        expect(mockNav.navigate).toHaveBeenCalledWith('BookingStep3Staff', { skipIfChosen: true });
    });
});

describe('«Мастер»', () => {
    test('«Любой мастер» first with its hint; a tap moves on to «Время»', async () => {
        jest.useFakeTimers();
        try {
            renderStep(<BookingStep3Staff />, { branchId: 'br-1', serviceIds: ['sv-1'] });
            expect(await screen.findByText('Покажем всё свободное время')).toBeTruthy();
            fireEvent.press(screen.getByTestId('booking-staff-st-1'));
            act(() => { jest.advanceTimersByTime(180); });
            expect(mockNav.navigate).toHaveBeenCalledWith('BookingStep5Time');
        } finally {
            jest.useRealTimers();
        }
    });

    test('skipIfChosen with a master who does the services: replaced by «Время»', async () => {
        mockParams = { skipIfChosen: true };
        renderStep(<BookingStep3Staff />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1' });
        await waitFor(() => expect(mockNav.replace).toHaveBeenCalledWith('BookingStep5Time'));
    });
});

describe('«Время»', () => {
    test('slots by part of day (business zone)', () => {
        const groups = groupSlotsByPartOfDay([SLOT_MORNING, SLOT_EVENING], 'Asia/Bishkek');
        expect(groups.morning).toEqual([SLOT_MORNING]);
        expect(groups.afternoon).toEqual([]);
        expect(groups.evening).toEqual([SLOT_EVENING]);
    });

    test('no day yet: the first day is selected, not just outlined', async () => {
        renderStep(<BookingStep5Time />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1' });
        const today = await screen.findByLabelText(/^Сегодня, /);
        await waitFor(() => expect(today.props.accessibilityState).toEqual(expect.objectContaining({ selected: true })));
    });

    test('grouped slots; choosing one slides up the summary bar «9 дек. • 10:00–11:00» with «Дальше»', async () => {
        mockSlots = [SLOT_MORNING, SLOT_EVENING];
        renderStep(<BookingStep5Time />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1', date: '2026-12-09' });
        expect(await screen.findByText('Утро')).toBeTruthy();
        expect(screen.getByText('Вечер')).toBeTruthy();
        expect(screen.queryByText('День')).toBeNull();
        expect(screen.queryByTestId('booking-time-summary')).toBeNull();
        fireEvent.press(screen.getByTestId('booking-slot-st-1:2026-12-09T04:00:00Z'));
        expect(screen.getByText(/^9 дек.( 2026)? • 10:00–11:00$/)).toBeTruthy();
        expect(screen.getByText('Стрижка · Айгуль')).toBeTruthy();
        expect(screen.getByText('от 400 сом')).toBeTruthy();
        fireEvent.press(screen.getByTestId('booking-time-summary-action'));
        expect(mockNav.navigate).toHaveBeenCalledWith('BookingStep6Confirm');
    });

    test('a day without free time says so inline; any master offers the next day', async () => {
        renderStep(<BookingStep5Time />, { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'any', date: '2026-12-09' });
        expect(await screen.findByText('На этот день мест нет')).toBeTruthy();
        expect(screen.queryByTestId('booking-time-summary')).toBeNull();
    });
});

describe('«Проверка»', () => {
    const seed: Seed = { branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1', date: '2026-12-09', slot: SLOT_MORNING };

    test('when, service, master, where, each with «Изменить»; the price and how it is paid', async () => {
        renderStep(<BookingStep6Confirm />, seed);
        expect(await screen.findByText('Ср, 9 декабря • 10:00–11:00')).toBeTruthy();
        expect(screen.getByText('Стрижка')).toBeTruthy();
        expect(screen.getByText('Айгуль')).toBeTruthy();
        expect(screen.getByText('Low Fade · Центр')).toBeTruthy();
        expect(screen.getByText('Стоимость')).toBeTruthy();
        expect(screen.getByText('от 400 сом')).toBeTruthy();
        expect(screen.getByText('Оплата в салоне после визита')).toBeTruthy();

        fireEvent.press(screen.getByLabelText('Изменить: Когда'));
        expect(mockNav.popTo).toHaveBeenCalledWith('BookingStep5Time');
        fireEvent.press(screen.getByLabelText('Изменить: Мастер'));
        expect(mockNav.popTo).toHaveBeenCalledWith('BookingStep5Time', { sheet: 'master' });
        fireEvent.press(screen.getByLabelText('Изменить: Где'));
        expect(mockNav.popTo).toHaveBeenCalledWith('BookingStep5Time', { sheet: 'branch' });
        // Услуга: back to the salon page with the services, master and day.
        fireEvent.press(screen.getByLabelText('Изменить: Услуга'));
        expect(mockNav.popTo).toHaveBeenCalledWith('Business', {
            slug: 'low-fade', previewName: 'Low Fade', branch: 'br-1', service: ['sv-1'], staff: 'st-1', day: '2026-12-09',
        });
    });

    test('«Записаться» calls the create mock; success opens «Вы записаны» in place of the flow', async () => {
        renderStep(<BookingStep6Confirm />, seed);
        fireEvent.press(await screen.findByTestId('booking-book'));
        expect(mockCreate).toHaveBeenCalledTimes(1);
        act(() => mockCreateSuccess?.('bk-9'));
        expect(mockNav.dispatch).toHaveBeenCalledTimes(1);
        const action = mockNav.dispatch.mock.calls[0][0]({ routes: [{ name: 'Main' }, { name: 'Booking' }, { name: 'BookingStep6Confirm' }] });
        expect(action.payload.routes).toEqual([
            { name: 'Main' },
            { name: 'BookingDone', params: { id: 'bk-9', when: 'Ср, 9 декабря • 10:00–11:00', salon: 'Low Fade', master: 'Айгуль' } },
        ]);
    });
});

describe('«Вы записаны»', () => {
    test('the check, the title, the visit, a success haptic, the status and the pending line', async () => {
        mockParams = { id: 'bk-1', when: 'Ср, 9 декабря • 10:00–11:00', salon: 'Low Fade', master: 'Айгуль' };
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <BookingDoneScreen />
            </QueryClientProvider>,
        );
        expect(screen.getByText('Вы записаны')).toBeTruthy();
        expect(screen.getByText('Ср, 9 декабря • 10:00–11:00')).toBeTruthy();
        expect(screen.getByText('Low Fade · Айгуль')).toBeTruthy();
        expect(screen.getByLabelText('Запись создана')).toBeTruthy();
        expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
        expect(await screen.findByText('В ожидании')).toBeTruthy();
        expect(screen.getByText('Салон подтвердит запись — мы сообщим.')).toBeTruthy();

        fireEvent.press(screen.getByText('Открыть запись'));
        expect(mockNav.replace).toHaveBeenCalledWith('BookingDetails', { id: 'bk-1' });
        fireEvent.press(screen.getByText('На главную'));
        expect(mockNav.reset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Main', params: { screen: 'Home' } }] });
    });
});

describe('«×»', () => {
    const empty = { branches: [], branchId: '', serviceIds: [], staffId: '', selectedSlot: null };

    test('asks only when something was chosen', () => {
        expect(hasBookingChoices(empty)).toBe(false);
        expect(hasBookingChoices({ ...empty, branches: [1], branchId: 'br-1' })).toBe(false);
        expect(hasBookingChoices({ ...empty, branches: [1, 2], branchId: 'br-1' })).toBe(true);
        expect(hasBookingChoices({ ...empty, serviceIds: ['sv-1'] })).toBe(true);
    });

    test('nothing chosen: it leaves without asking', async () => {
        renderStep(<BookingCancelButton />, { branches: [TWO_BRANCHES[0]] });
        fireEvent.press(await screen.findByLabelText('Выйти из записи'));
        await waitFor(() => expect(mockNav.dispatch).toHaveBeenCalledTimes(1));
        expect(mockConfirm).not.toHaveBeenCalled();
    });

    test('«Выйти из записи?» with «Остаться» / «Выйти»; leaving goes back to where the flow started', async () => {
        renderStep(<BookingCancelButton />, { branchId: 'br-1', serviceIds: ['sv-1'] });
        fireEvent.press(await screen.findByLabelText('Выйти из записи'));
        await waitFor(() => expect(mockNav.dispatch).toHaveBeenCalledTimes(1));
        expect(mockConfirm).toHaveBeenCalledWith({
            title: 'Выйти из записи?',
            message: 'Выбранное не сохранится.',
            confirmLabel: 'Выйти',
            cancelLabel: 'Остаться',
        });
        const action = mockNav.dispatch.mock.calls[0][0]({ routes: [{ name: 'Main' }, { name: 'Business' }, { name: 'Booking' }, { name: 'BookingStep2Service' }] });
        expect(action.payload.routes).toEqual([{ name: 'Main' }, { name: 'Business' }]);
    });
});
