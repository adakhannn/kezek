/**
 * M4 — direction C «Время» and «Проверка» (docs/design/CLIENT_DESIGN_DIRECTION.md §3.6, §4.3, §5.3):
 * the flow entry (redirect without services, presets straight to «Время»), the choice chips and the
 * master / branch sheets, the 14-day ribbon with package S counts (the chosen day's count is the
 * live number of buttons), the summary bar and the choice that follows the list, and the pure
 * rules behind them. Nothing here creates a booking.
 */
import React, { useEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { addDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';

import { BookingProvider, useBooking } from '../../contexts/BookingContext';
import { createTranslate } from '../../i18n';
import BookingScreen from '../../screens/BookingScreen';
import BookingStep5Time from '../../screens/booking/BookingStep5Time';
import { branchesForSelection } from '../../screens/booking/BranchSheet';
import {
    dayHeading,
    dayStripItems,
    monthCaption,
    nextOpenDay,
    nothingInRibbon,
    openingDay,
    salonCallHref,
    type DayCount,
} from '../../screens/booking/timeStepModel';
import { dayCountsPath, parseDayCounts } from '../../screens/booking/useDayCounts';
import { durationText } from '../../utils/format';
import { createTestQueryClient } from '../testQueryClient';

jest.unmock('../../contexts/BookingContext');

const mockNav = {
    navigate: jest.fn(),
    replace: jest.fn(),
    popTo: jest.fn(),
    dispatch: jest.fn(),
    setParams: jest.fn(),
    goBack: jest.fn(),
    setOptions: jest.fn(),
};
let mockParams: Record<string, unknown> | undefined = {};
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNav,
    useRoute: () => ({ params: mockParams }),
    CommonActions: { reset: (state: unknown) => ({ type: 'RESET', payload: state }) },
}));
jest.mock('../../lib/analytics', () => ({ trackMobileEvent: jest.fn() }));
const mockApi = jest.fn();
jest.mock('../../lib/api', () => ({ apiRequest: (...args: unknown[]) => mockApi(...args) }));

const SERVICES = [
    { id: 'sv-1', name_ru: 'Стрижка', duration_min: 60, price_from: 400, price_to: 600, branch_id: 'br-1' },
    { id: 'sv-2', name_ru: 'Борода', duration_min: 40, price_from: 200, price_to: null, branch_id: 'br-1' },
];
jest.mock('../../screens/booking/useBookingStep2Services', () => ({
    useBookingStep2Services: ({ setServices }: { setServices: (services: unknown[]) => void }) => {
        const { useEffect: effect } = jest.requireActual('react');
        effect(() => setServices(SERVICES), [setServices]);
        return { servicesData: SERVICES, isLoading: false, hasError: false, isRetrying: false, retry: jest.fn() };
    },
}));
const STAFF = [
    { id: 'st-1', full_name: 'Айгуль', branch_id: 'br-1', avatar_url: null, review_avg: null, review_count: 0 },
    { id: 'st-2', full_name: 'Бектур', branch_id: 'br-1', avatar_url: null, review_avg: null, review_count: 0 },
];
jest.mock('../../screens/booking/useBookingStep3Staff', () => ({
    useBookingStep3Staff: ({ setStaff }: { setStaff: (staff: unknown[]) => void }) => {
        const { useEffect: effect } = jest.requireActual('react');
        effect(() => setStaff(STAFF), [setStaff]);
        return { staffData: STAFF, isLoading: false, hasError: false, isRetrying: false, retry: jest.fn() };
    },
}));
type MockSlot = { staff_id: string; branch_id: string; start_at: string; end_at: string };
let mockSlots: MockSlot[] = [];
let mockSlotsLoaded = true;
jest.mock('../../screens/booking/useBookingStep5Slots', () => ({
    useBookingStep5Slots: () => ({
        slots: mockSlots, loaded: mockSlotsLoaded, domainErrorMessage: null, isLoading: false, refetch: jest.fn(), showOfflineBanner: false,
        worksElsewhere: false,
    }),
}));
jest.mock('../../screens/booking/useBookingWorkLocations', () => ({ useBookingWorkLocationsAnswer: () => ({ data: undefined, isLoading: false }) }));
jest.mock('../../screens/booking/useClientDayBookings', () => ({ useClientDayBookings: () => ({ data: 0, isError: false, refetch: jest.fn(), isFetching: false }) }));
jest.mock('../../screens/booking/useBookingSessionUser', () => ({ useBookingSessionUser: () => ({ userId: null, ready: true }) }));
jest.mock('../../screens/booking/useNearestSlotDay', () => ({ useNearestSlotDay: () => 'idle' }));
// «Позвонить в салон» reads the salon page's (cached) data only in the «nothing in two weeks» state.
const mockPageData = jest.fn((_slug: string | undefined): { data: unknown } => ({ data: undefined }));
jest.mock('../../screens/business/useBusinessPageData', () => ({ useBusinessPageData: (slug: string | undefined) => mockPageData(slug) }));
const mockHydrate = { data: null as null | { business: unknown; branches: unknown[] } };
jest.mock('../../screens/bookingFlow/useBookingScreenData', () => ({
    useBookingPromotions: () => undefined,
    useBookingScreenData: () => {
        const { useEffect: effect } = jest.requireActual('react');
        const { useBooking: use } = require('../../contexts/BookingContext');
        const booking = use();
        const data = mockHydrate.data;
        effect(() => {
            if (data) booking.hydrateInitialData(data);
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [data]);
        return { isLoading: !data, initialData: data ?? undefined, isNotFound: false, hasError: false, isRetrying: false, retry: jest.fn() };
    },
}));

const TZ = 'Asia/Bishkek';
const day = (offset: number) => formatInTimeZone(addDays(new Date(), offset), TZ, 'yyyy-MM-dd');
const DAYS = Array.from({ length: 14 }, (_, index) => day(index));
const at = (offset: number, hhmm: string) => new Date(`${day(offset)}T${hhmm}:00+06:00`).toISOString();

const BUSINESS = { id: 'biz-1', name: 'Low Fade', slug: 'low-fade', tz: TZ, review_avg: null, review_count: 0 };
const ONE_BRANCH = [{ id: 'br-1', name: 'Центр', address: 'Ош, улица Ленина, 12', review_avg: null, review_count: 0 }];
const TWO_BRANCHES = [...ONE_BRANCH, { id: 'br-2', name: 'Юг', address: 'Ош, Масалиева, 3', review_avg: null, review_count: 0 }];

/** S4 answer: day 0 off, day 1 full, day 2 open with 5, day 3 open with 12, the rest off. */
function countsAnswer(overrides: Record<number, { state: string; count: number }> = {}) {
    return {
        ok: true,
        data: {
            branchId: 'br-1',
            tz: TZ,
            days: DAYS.map((value, index) => {
                const base = overrides[index] ?? (index === 1 ? { state: 'full', count: 0 } : index === 2 ? { state: 'open', count: 5 } : index === 3 ? { state: 'open', count: 12 } : { state: 'off', count: 0 });
                return { day: value, ...base, firstStartAt: null, window: base.state === 'off' ? null : { start: '09:00', end: '20:00' } };
            }),
        },
    };
}

type Seed = { branches?: typeof TWO_BRANCHES; serviceIds?: string[]; staffId?: string; date?: string };

function Seeded({ seed, children }: { seed: Seed; children: React.ReactNode }) {
    const booking = useBooking();
    const [ready, setReady] = useState(false);
    useEffect(() => {
        booking.hydrateInitialData({ business: BUSINESS, branches: seed.branches ?? ONE_BRANCH } as never);
        booking.setBranchId('br-1');
        (seed.serviceIds ?? ['sv-1']).forEach(booking.toggleServiceId);
        booking.setStaffId(seed.staffId ?? 'any');
        if (seed.date) booking.setSelectedDate(seed.date);
        setReady(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return ready ? <>{children}</> : null;
}

let probe: ReturnType<typeof useBooking>['bookingData'] | null = null;
let choose: ReturnType<typeof useBooking>['setSelectedSlot'] = () => undefined;
function Probe() {
    const booking = useBooking();
    probe = booking.bookingData;
    choose = booking.setSelectedSlot;
    return null;
}

function renderTime(seed: Seed = {}) {
    const client = createTestQueryClient();
    const tree = () => (
        <QueryClientProvider client={client}>
            <BookingProvider>
                <Seeded seed={seed}><BookingStep5Time /><Probe /></Seeded>
            </BookingProvider>
        </QueryClientProvider>
    );
    const view = render(tree());
    /** The step reads its (mocked) times again. */
    return { ...view, again: () => view.rerender(tree()) };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockSlots = [];
    mockSlotsLoaded = true;
    probe = null;
    mockApi.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/public/availability/days') ? countsAnswer() : { ok: true, data: [] }));
});

describe('time step rules', () => {
    const counts = new Map<string, DayCount>(parseDayCounts(countsAnswer()));
    const tRu = createTranslate('ru');

    test('opening day: the carried day with free time, else the first open day; nothing open keeps it', () => {
        expect(openingDay(DAYS, DAYS[3], counts)).toBeNull();
        expect(openingDay(DAYS, DAYS[1], counts)).toBe(DAYS[2]);
        expect(openingDay(DAYS, '', counts)).toBe(DAYS[2]);
        // Weeks that were not read: the chosen day stays.
        expect(openingDay([...DAYS, '2099-01-20'], '2099-01-20', counts)).toBeNull();
        const none = new Map(DAYS.map((value) => [value, { state: 'full' as const, count: 0, window: null }]));
        expect(openingDay(DAYS, DAYS[4], none)).toBeNull();
        expect(openingDay(DAYS, '', none)).toBe(DAYS[0]);
        expect(nextOpenDay(DAYS, DAYS[2], counts)).toBe(DAYS[3]);
        expect(nothingInRibbon(DAYS, none)).toBe(true);
        expect(nothingInRibbon(DAYS, counts)).toBe(false);
        expect(nothingInRibbon(DAYS, null)).toBe(false);
    });

    test('day chips: counts, struck days with their reason, the live count of the chosen day, skeleton bars', () => {
        const items = dayStripItems({ dates: DAYS, today: DAYS[0], locale: 'ru', t: tRu, counts, countsLoading: false, isDayOff: () => false, live: { day: DAYS[2], count: 2 } });
        expect(items[0]).toEqual(expect.objectContaining({ available: false, count: undefined }));
        expect(items[0].accessibilityLabel).toMatch(/^Сегодня, .+, выходной$/);
        expect(items[1].accessibilityLabel).toMatch(/, нет свободного времени$/);
        expect(items[2]).toEqual(expect.objectContaining({ available: true, count: 2 }));
        expect(items[2].accessibilityLabel).toMatch(/, 2 варианта времени$/);
        expect(items[3]).toEqual(expect.objectContaining({ count: 12 }));
        expect(items[3].accessibilityLabel).toMatch(/, 12 вариантов времени$/);
        expect(items.every((item) => item.month === undefined)).toBe(true);
        const loading = dayStripItems({ dates: DAYS, today: DAYS[0], locale: 'ru', t: tRu, counts: null, countsLoading: true, isDayOff: () => false, live: null });
        expect(loading[0].count).toBeNull();
        const failed = dayStripItems({ dates: DAYS, today: DAYS[0], locale: 'ru', t: tRu, counts: null, countsLoading: false, isDayOff: (value) => value === DAYS[5], live: null });
        expect(failed[0].count).toBeUndefined();
        expect(failed[5]).toEqual(expect.objectContaining({ available: false }));
    });

    test('month caption, day heading and durations in ru, ky and en', () => {
        expect(monthCaption(['2026-12-20', '2026-12-31'], 'ru')).toBe('Декабрь');
        expect(monthCaption(['2026-12-25', '2027-01-07'], 'ru')).toBe('Декабрь – январь');
        expect(monthCaption(['2026-12-25', '2027-01-07'], 'ky')).toBe('Декабрь – январь');
        expect(monthCaption(['2026-12-25', '2027-01-07'], 'en')).toBe('December – January');
        expect(dayHeading('2026-12-09', 'ru')).toBe('Среда, 9 декабря');
        expect(dayHeading('2026-12-09', 'ky')).toBe('Шаршемби, 9-декабрь');
        expect(dayHeading('2026-12-09', 'en')).toBe('Wednesday, December 9');
        expect(durationText(45, tRu)).toBe('45 мин');
        expect(durationText(60, tRu)).toBe('1 ч');
        expect(durationText(100, tRu)).toBe('1 ч 40 мин');
        expect(durationText(100, createTranslate('ky'))).toBe('1 саат 40 мүн');
        expect(durationText(100, createTranslate('en'))).toBe('1 h 40 min');
    });

    test('S4 request: sorted services, no staff for any master; malformed days are left out', () => {
        expect(dayCountsPath({ branchId: 'br-1', serviceIds: ['sv-2', 'sv-1'], staffId: null, from: '2026-12-08', days: 14 }))
            .toBe('/public/availability/days?branch=br-1&service=sv-1&service=sv-2&from=2026-12-08&days=14');
        expect(dayCountsPath({ branchId: 'br-1', serviceIds: ['sv-1'], staffId: 'st-1', from: '2026-12-08', days: 14 })).toContain('&staff=st-1&');
        const parsed = parseDayCounts({ ok: true, data: { days: [{ day: '2026-12-09', state: 'open', count: 3, window: null }, { day: 5, state: 'open' }, { day: '2026-12-10', state: 'weird' }] } });
        expect([...parsed.keys()]).toEqual(['2026-12-09']);
        expect(() => parseDayCounts({ ok: true, data: [] })).toThrow();
        // A closed branch is said, not called a day off; an answer of an older server has no closure.
        const closed = parseDayCounts({ ok: true, data: { days: [{ day: DAYS[0], state: 'off', count: 0, closure: { until: DAYS[1], note: 'Ремонт' } }, { day: DAYS[1], state: 'off', count: 0 }] } });
        expect([closed.get(DAYS[0])?.closure, closed.get(DAYS[1])?.closure]).toEqual([{ until: DAYS[1], note: 'Ремонт' }, undefined]);
        const items = dayStripItems({ dates: DAYS.slice(0, 2), today: DAYS[0], locale: 'ru', t: tRu, counts: closed, countsLoading: false, isDayOff: () => false, live: null });
        expect(items.map((item) => [item.available, /филиал закрыт/.test(item.accessibilityLabel ?? '')])).toEqual([[false, true], [false, false]]);
    });

    test('branch sheet: only branches that have every chosen service, mapped by name', () => {
        const services = [
            { id: 'a1', name_ru: 'Стрижка', branch_id: 'br-1' },
            { id: 'a2', name_ru: 'Борода', branch_id: 'br-1' },
            { id: 'b1', name_ru: 'стрижка ', branch_id: 'br-2' },
            { id: 'c1', name_ru: 'Стрижка', branch_id: 'br-3' },
            { id: 'c2', name_ru: 'Борода', branch_id: 'br-3' },
        ];
        const branches = [{ id: 'br-1' }, { id: 'br-2' }, { id: 'br-3' }];
        expect(branchesForSelection(branches, services, ['a1', 'a2'], 'br-1')).toEqual([
            { branch: { id: 'br-1' }, serviceIds: ['a1', 'a2'] },
            { branch: { id: 'br-3' }, serviceIds: ['c1', 'c2'] },
        ]);
        expect(branchesForSelection(branches, services, ['a1'], 'br-1').map((item) => item.serviceIds)).toEqual([['a1'], ['b1'], ['c1']]);
    });
});

describe('«Время»', () => {
    test('counts from S without the Authorization header; the ribbon opens on the first open day', async () => {
        renderTime({ date: DAYS[1] });
        await waitFor(() => expect(probe?.selectedDate).toBe(DAYS[2]));
        const [endpoint, options] = mockApi.mock.calls.find(([path]) => String(path).startsWith('/public/availability/days'))!;
        expect(endpoint).toBe(`/public/availability/days?branch=br-1&service=sv-1&from=${DAYS[0]}&days=14`);
        expect(options).toEqual({ skipAuth: true });
        expect(screen.getByTestId(`booking-day-${DAYS[0]}`).props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
        expect(screen.getByTestId(`booking-day-${DAYS[1]}`).props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
        expect(screen.getByTestId(`booking-day-${DAYS[3]}-bar-fill`)).toBeTruthy();
    });

    test('«Ещё»: two more weeks with their own question, up to the last day of booking (W-022)', async () => {
        mockApi.mockImplementation(async (endpoint: string) => {
            const from = /from=([\d-]+)/.exec(endpoint)?.[1];
            const days = Number(/days=(\d+)/.exec(endpoint)?.[1]);
            const start = Date.parse(`${from}T00:00:00Z`);
            return { ok: true, data: { days: Array.from({ length: days }, (_, index) => {
                const value = new Date(start + index * 86_400_000).toISOString().slice(0, 10);
                return { day: value, state: value === day(20) ? 'open' : 'full', count: value === day(20) ? 4 : 0, window: null };
            }) } };
        });
        renderTime();
        fireEvent.press(await screen.findByTestId('booking-more-days-empty'));
        await waitFor(() => expect(probe?.selectedDate).toBe(day(20)));
        expect(mockApi.mock.calls.map(([path]) => String(path)).filter((path) => path.includes(`from=${day(14)}&days=14`))).toHaveLength(1);
        for (const last of [41, 55, 60]) {
            fireEvent.press(screen.getByTestId('booking-day-more'));
            expect(await screen.findByTestId(`booking-day-${day(last)}`)).toBeTruthy();
        }
        expect(screen.queryByTestId('booking-day-more')).toBeNull();
    });

    test('«Любой мастер»: the count equals the buttons, the bar names the assigned master', async () => {
        mockSlots = [
            { staff_id: 'st-2', branch_id: 'br-1', start_at: at(2, '10:00'), end_at: at(2, '11:00') },
            { staff_id: 'st-1', branch_id: 'br-1', start_at: at(2, '15:00'), end_at: at(2, '16:00') },
        ];
        renderTime({ date: DAYS[2] });
        expect(await screen.findByText('Утро')).toBeTruthy();
        expect(screen.getAllByText('10:00')).toHaveLength(1);
        expect(screen.getByTestId('booking-day-count').props.children).toBe('2 варианта');
        // S said 5; the chosen day's bar shows the 2 buttons below it.
        await waitFor(() => expect(screen.getByTestId(`booking-day-${DAYS[2]}`).props.accessibilityLabel).toMatch(/, 2 варианта времени$/));
        expect(screen.getByLabelText('10:00, мастер Бектур')).toBeTruthy();
        // The day's load is said by the ribbon and the count, not by a third strip (audit U22).
        expect(screen.queryByTestId('booking-day-strip')).toBeNull();

        fireEvent.press(screen.getByLabelText('10:00, мастер Бектур'));
        expect(screen.getByText('Стрижка · Бектур')).toBeTruthy();
        expect(screen.getByText('400–600 сом')).toBeTruthy();
        expect(screen.getByLabelText('Выбранное время')).toBeTruthy();
        fireEvent.press(screen.getByTestId('booking-time-summary-action'));
        expect(mockNav.navigate).toHaveBeenCalledWith('BookingStep6Confirm');
    });

    test('the choice follows the list: another master of the same time, and nothing when the time is taken', async () => {
        const slot = (staffId: string): MockSlot => ({ staff_id: staffId, branch_id: 'br-1', start_at: at(2, '10:00'), end_at: at(2, '11:00') });
        mockSlots = [slot('st-2')];
        const { again } = renderTime({ date: DAYS[2] });
        fireEvent.press(await screen.findByLabelText('10:00, мастер Бектур'));
        expect(probe?.selectedSlot?.staff_id).toBe('st-2');

        // Бектур was booked meanwhile, Айгуль is free then.
        mockSlots = [slot('st-1')];
        again();
        await waitFor(() => expect(probe?.selectedSlot?.staff_id).toBe('st-1'));
        expect(screen.getByText('Стрижка · Айгуль')).toBeTruthy();

        // While the times are being read nothing is dropped.
        mockSlots = [];
        mockSlotsLoaded = false;
        again();
        expect(probe?.selectedSlot?.staff_id).toBe('st-1');
        mockSlotsLoaded = true;
        again();
        await waitFor(() => expect(probe?.selectedSlot).toBeNull());
        expect(screen.queryByLabelText('Выбранное время')).toBeNull();
    });

    test('a time that was sent stays, whatever the list says: only the server knows about it now', async () => {
        const slot: MockSlot = { staff_id: 'st-2', branch_id: 'br-1', start_at: at(2, '10:00'), end_at: at(2, '11:00') };
        mockSlots = [slot];
        const { again } = renderTime({ date: DAYS[2] });
        fireEvent.press(await screen.findByLabelText('10:00, мастер Бектур'));
        act(() => choose({ ...slot, sent: true }));

        // The visit may be the very reason why the time is not in the list any more, and the day not open.
        mockSlots = [];
        again();
        await act(async () => undefined);
        expect(probe?.selectedSlot).toEqual({ ...slot, sent: true });
        expect(probe?.selectedDate).toBe(DAYS[2]);

        // The server has refused it: the client chooses again, and the choice follows the list as before.
        act(() => choose(null));
        mockSlots = [{ ...slot, start_at: at(2, '12:00'), end_at: at(2, '13:00') }];
        again();
        fireEvent.press(await screen.findByLabelText('12:00, мастер Бектур'));
        mockSlots = [];
        again();
        await waitFor(() => expect(probe?.selectedSlot).toBeNull());
    });

    test('chips: services (back to the salon page with the choice), «Любой мастер ▾», no branch chip with one branch', async () => {
        renderTime({ serviceIds: ['sv-1', 'sv-2'], date: DAYS[3] });
        expect(await screen.findByText('2 услуги')).toBeTruthy();
        expect(screen.getByLabelText('2 услуги 1 ч 40 мин')).toBeTruthy();
        expect(screen.getByTestId('booking-chips-master')).toBeTruthy();
        expect(screen.queryByTestId('booking-chips-branch')).toBeNull();
        fireEvent.press(screen.getByTestId('booking-chips-services'));
        expect(mockNav.popTo).toHaveBeenCalledWith('Business', {
            slug: 'low-fade', previewName: 'Low Fade', branch: 'br-1', service: ['sv-1', 'sv-2'], day: DAYS[3],
        });
    });

    test('master sheet: «Любой мастер» first, a tap chooses and closes after 180 ms; counts reload for the master', async () => {
        jest.useFakeTimers();
        try {
            renderTime({ date: DAYS[3] });
            fireEvent.press(await screen.findByTestId('booking-chips-master'));
            expect(screen.getByText('Покажем всё свободное время')).toBeTruthy();
            fireEvent.press(screen.getByTestId('booking-master-st-1'));
            expect(probe?.staffId).toBe('st-1');
            act(() => { jest.advanceTimersByTime(180); });
            await waitFor(() => expect(mockApi.mock.calls.some(([path]) => String(path).includes('&staff=st-1&'))).toBe(true));
            expect(screen.getByText('Айгуль')).toBeTruthy();
        } finally {
            jest.useRealTimers();
        }
    });

    test('«Изменить» on «Проверка» opens the master sheet on arrival', async () => {
        mockParams = { sheet: 'master' };
        renderTime({ date: DAYS[3] });
        expect(await screen.findByText('Покажем всё свободное время')).toBeTruthy();
        expect(mockNav.setParams).toHaveBeenCalledWith({ sheet: undefined });
    });

    test('branch chip with two branches; the sheet lists branches with the services and switches with them', async () => {
        const { supabase } = jest.requireMock('../../lib/supabase') as { supabase: { from: jest.Mock } };
        const rows = [
            { id: 'sv-1', name_ru: 'Стрижка', branch_id: 'br-1' },
            { id: 'sv-9', name_ru: 'Стрижка', branch_id: 'br-2' },
        ];
        const chain: Record<string, unknown> = {};
        chain.select = jest.fn(() => chain);
        chain.eq = jest.fn(() => chain);
        chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve);
        supabase.from.mockImplementation(() => chain);
        jest.useFakeTimers();
        try {
            renderTime({ branches: TWO_BRANCHES, date: DAYS[3] });
            fireEvent.press(await screen.findByTestId('booking-chips-branch'));
            fireEvent.press(await screen.findByTestId('booking-branch-option-br-2'));
            expect(probe?.branchId).toBe('br-2');
            expect(probe?.serviceIds).toEqual(['sv-9']);
            expect(probe?.staffId).toBe('any');
            act(() => { jest.advanceTimersByTime(180); });
        } finally {
            jest.useRealTimers();
            supabase.from.mockReset();
        }
    });

    test('an empty day offers the nearest day with free time from the counts', async () => {
        mockApi.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/public/availability/days')
            ? countsAnswer({ 2: { state: 'open', count: 3 }, 3: { state: 'open', count: 4 } })
            : { ok: true, data: [] }));
        renderTime({ date: DAYS[2] });
        expect(await screen.findByText('На этот день мест нет')).toBeTruthy();
        fireEvent.press(await screen.findByTestId('booking-nearest-day'));
        expect(probe?.selectedDate).toBe(DAYS[3]);
    });

    test('nothing in two weeks with a master: «Выбрать другого мастера» opens the master sheet', async () => {
        mockApi.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/public/availability/days')
            ? countsAnswer(Object.fromEntries(DAYS.map((_, index) => [index, { state: 'full', count: 0 }])))
            : { ok: true, data: [] }));
        renderTime({ staffId: 'st-1', date: DAYS[0] });
        expect(await screen.findByText('На 2 недели вперёд мест нет')).toBeTruthy();
        expect(screen.queryByTestId('booking-call-salon')).toBeNull();
        fireEvent.press(screen.getByTestId('booking-other-master'));
        expect(await screen.findByText('Покажем всё свободное время')).toBeTruthy();
    });

    test('nothing in two weeks with «Любой мастер»: «Позвонить» calls the branch phone (W4 parity)', async () => {
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
        mockPageData.mockImplementation((slug) => ({
            data: slug === 'low-fade' ? {
                business: { contact_phone: '+996 555 000 111', phones: ['+996 700 1'] },
                branches: [{ id: 'br-1', contact_phone: '+996 (777) 12-34-56' }],
            } : undefined,
        }));
        mockApi.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/public/availability/days')
            ? countsAnswer(Object.fromEntries(DAYS.map((_, index) => [index, { state: 'full', count: 0 }])))
            : { ok: true, data: [] }));
        renderTime({ date: DAYS[0] });
        expect(await screen.findByText('На 2 недели вперёд мест нет')).toBeTruthy();
        expect(screen.queryByTestId('booking-other-master')).toBeNull();
        fireEvent.press(await screen.findByText('Позвонить'));
        expect(openURL).toHaveBeenCalledWith('tel:+996777123456');
        openURL.mockRestore();
        mockPageData.mockImplementation(() => ({ data: undefined }));
    });

    test('nothing in two weeks with «Любой мастер» and no phone anywhere: no call button', async () => {
        mockPageData.mockImplementation(() => ({ data: { business: { contact_phone: null, phones: [] }, branches: [{ id: 'br-1', contact_phone: null }] } }));
        mockApi.mockImplementation(async (endpoint: string) => (endpoint.startsWith('/public/availability/days')
            ? countsAnswer(Object.fromEntries(DAYS.map((_, index) => [index, { state: 'full', count: 0 }])))
            : { ok: true, data: [] }));
        renderTime({ date: DAYS[0] });
        expect(await screen.findByText('На 2 недели вперёд мест нет')).toBeTruthy();
        expect(screen.queryByTestId('booking-call-salon')).toBeNull();
        mockPageData.mockImplementation(() => ({ data: undefined }));
    });

    test('salonCallHref: branch phone, else the business contact phone, else its first phone; digits and + only', () => {
        expect(salonCallHref({ contact_phone: '+996 555', phones: ['0700'] }, { contact_phone: '+996 (777) 1' })).toBe('tel:+9967771');
        expect(salonCallHref({ contact_phone: '+996 555 01', phones: ['0700'] }, { contact_phone: null })).toBe('tel:+99655501');
        expect(salonCallHref({ contact_phone: null, phones: ['0700 12'] }, undefined)).toBe('tel:070012');
        expect(salonCallHref({ contact_phone: '', phones: [] }, null)).toBeNull();
        expect(salonCallHref(null, null)).toBeNull();
        expect(createTranslate('ky')('booking.time.callSalon')).toBe('Чалуу');
        expect(createTranslate('en')('booking.time.callSalon')).toBe('Call');
    });
});

describe('the flow entry', () => {
    beforeEach(() => {
        mockHydrate.data = null;
    });

    function renderEntry() {
        return render(
            <QueryClientProvider client={createTestQueryClient()}>
                <BookingProvider>
                    <BookingScreen />
                    <Probe />
                </BookingProvider>
            </QueryClientProvider>,
        );
    }

    test('without services: the salon page, with the branch and master kept', () => {
        mockParams = { slug: 'low-fade', branch: 'br-2', staff: 'st-1', previewName: 'Low Fade' };
        renderEntry();
        expect(mockNav.replace).toHaveBeenCalledWith('Business', { slug: 'low-fade', previewName: 'Low Fade', branch: 'br-2', staff: 'st-1' });
    });

    test('«Выбрать время»: branch, services, «Любой мастер» and the day, then straight to «Время»', async () => {
        mockHydrate.data = { business: BUSINESS, branches: TWO_BRANCHES };
        mockParams = { slug: 'low-fade', branch: 'br-1', service: ['sv-1', 'sv-2'], day: DAYS[3] };
        renderEntry();
        expect(screen.getByLabelText('Шаг 2 из 3: Время')).toBeTruthy();
        await waitFor(() => expect(mockNav.replace).toHaveBeenCalledWith('BookingStep5Time'));
        expect(probe).toEqual(expect.objectContaining({ branchId: 'br-1', serviceIds: ['sv-1', 'sv-2'], staffId: 'any', selectedDate: DAYS[3] }));
    });

    test('several branches and none given: the salon page picks the branch of the services', async () => {
        mockHydrate.data = { business: BUSINESS, branches: TWO_BRANCHES };
        mockParams = { slug: 'low-fade', service: 'sv-1' };
        renderEntry();
        await waitFor(() => expect(mockNav.replace).toHaveBeenCalledWith('Business', { slug: 'low-fade', previewName: 'Low Fade', service: ['sv-1'] }));
    });

    test('«Записаться снова» without a master: «Время» with «Любой мастер» and the notice', async () => {
        mockHydrate.data = { business: BUSINESS, branches: ONE_BRANCH };
        mockParams = { slug: 'low-fade', branch: 'br-1', service: ['sv-1'], rebook: '1' };
        renderEntry();
        await waitFor(() => expect(mockNav.replace).toHaveBeenCalledWith('BookingStep5Time'));
        expect(probe?.staffId).toBe('any');
        expect(probe?.rebook).toEqual(expect.objectContaining({ staffNotice: true, searchDay: false }));
    });
});
