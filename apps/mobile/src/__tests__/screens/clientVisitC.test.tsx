/**
 * M5 of the client redesign (docs/design/CLIENT_DESIGN_DIRECTION.md §5.5–§5.7, direction C «Ритм»):
 * «Вы записаны», booking details with the reschedule sheet (ribbon with package S counts, the C slot
 * grid), «Мои записи», and where «Записаться снова» / «Повторить» lead. Data and calls are mocked;
 * the reschedule RPC and POST are the existing ones.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { Linking, StyleSheet } from 'react-native';
import { formatInTimeZone } from 'date-fns-tz';
import * as SecureStore from 'expo-secure-store';

import { LanguageProvider } from '../../i18n';
import { setRequestLocale } from '../../i18n/locale';
import { LOCALE_STORAGE_KEY } from '../../i18n/localeStorage';
import { apiRequest } from '../../lib/api';
import { rescheduleDays } from '../../lib/bookingReschedule';
import { canOfferPush, enablePushNotifications } from '../../lib/pushNotifications';
import { supabase } from '../../lib/supabase';
import BookingDetailsScreen from '../../screens/BookingDetailsScreen';
import CabinetScreen from '../../screens/CabinetScreen';
import BookingDoneScreen from '../../screens/booking/BookingDoneScreen';
import { dayHeading, monthCaption, type DayCount } from '../../screens/booking/timeStepModel';
import {
    rescheduleNearestDay,
    rescheduleOpeningDay,
} from '../../screens/bookingDetails/useRescheduleDayCounts';
import { typeScale } from '../../constants/theme';
import { createTestQueryClient } from '../testQueryClient';

const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> = { id: 'b-1' };

jest.mock('@react-navigation/native', () => ({
    NavigationContainer: ({ children }: { children: React.ReactNode }) => children,
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn(), reset: jest.fn(), replace: jest.fn(), setOptions: jest.fn() }),
    useRoute: () => ({ params: mockParams }),
}));

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.mock('../../lib/pushNotifications', () => ({
    ...jest.requireActual<typeof import('../../lib/pushNotifications')>('../../lib/pushNotifications'),
    canOfferPush: jest.fn(async () => false),
    enablePushNotifications: jest.fn(async () => 'enabled'),
}));

jest.mock('../../lib/offlineBookingsStorage', () => ({
    loadOfflineBookings: jest.fn(async () => null),
    saveOfflineBookings: jest.fn(async () => undefined),
}));

jest.setTimeout(30000);

const TZ = 'Asia/Bishkek';
const api = apiRequest as jest.MockedFunction<typeof apiRequest>;
const rpc = supabase.rpc as unknown as jest.Mock;
const from = supabase.from as unknown as jest.Mock;
const getSession = supabase.auth.getSession as unknown as jest.Mock;
const getUser = (supabase as unknown as { auth: { getUser: jest.Mock } }).auth.getUser;

const DAYS = rescheduleDays(TZ);
const [D0, , D2, D3, D4] = DAYS;

/** A UTC instant at `hh:00` Bishkek time (UTC+6) on a YYYY-MM-DD day. */
function bishkek(day: string, hour: number) {
    return new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+06:00`).toISOString();
}

const upcoming = {
    id: 'b-1',
    start_at: bishkek(D2, 16),
    end_at: bishkek(D2, 17),
    status: 'confirmed',
    viewer_role: 'client',
    biz_id: 'biz-1',
    branch_id: 'br-1',
    staff_id: 'st-1',
    // W5: the details answer carries the booking's service ids (sorted); the app reads nothing else for them.
    service_ids: ['sv-1', 'sv-2'],
    benefit_applied: false,
    service: { name_ru: 'Стрижка', duration_min: 60, price_from: 1000, price_to: 1500 },
    staff: { full_name: 'Айбек Асанов' },
    business: { name: 'Салон Ала-Тоо', slug: 'ala-too', phones: [], tz: TZ },
    branch: { name: 'Центр', address: null },
};

type CountsAnswer = { day: string; state: DayCount['state']; count: number }[] | 'unavailable';

/** Details, S4 counts (or a 503), work locations unknown, the reschedule POST. */
function serve(details: Record<string, unknown>, counts: CountsAnswer) {
    api.mockImplementation(async (endpoint: string) => {
        const path = String(endpoint);
        if (path.startsWith('/public/availability/days')) {
            if (counts === 'unavailable') throw Object.assign(new Error('Service unavailable'), { status: 503 });
            return { ok: true, data: { branchId: 'br-1', tz: TZ, days: counts.map((item) => ({ ...item, window: null })) } } as never;
        }
        if (path.startsWith('/api/public/work-locations')) throw new Error('not in this test');
        if (path.endsWith('/reschedule')) return { ok: true, data: { rescheduled: true } } as never;
        return { ok: true, data: details } as never;
    });
}

/** Direct table reads answer nothing (the screen reads no booking rows of its own). */
function emptyTables() {
    from.mockImplementation(() => {
        const chain: Record<string, jest.Mock> = {};
        for (const name of ['select', 'eq', 'in', 'gte', 'lt', 'order']) chain[name] = jest.fn(() => chain);
        chain.maybeSingle = jest.fn(async () => ({ data: null, error: null }));
        chain.limit = jest.fn(async () => ({ data: [], error: null }));
        return chain;
    });
}

/** Two free starts at 12:00 and 15:00 of master st-1 on every asked day. */
function slotsEveryDay(perDay: (day: string) => number[] = () => [12, 15]) {
    rpc.mockImplementation(async (_name: string, args: { p_day: string }) => ({
        data: perDay(args.p_day).map((hour) => bishkek(args.p_day, hour)),
        error: null,
    }));
}

function withClient(node: React.ReactElement) {
    return render(<QueryClientProvider client={createTestQueryClient()}>{node}</QueryClientProvider>);
}

async function openSheet() {
    fireEvent.press(await screen.findByTestId('booking-details-reschedule', {}, { timeout: 5000 }));
    return screen.findByTestId('reschedule-sheet');
}

function chip(day: string) {
    return screen.getByTestId(`reschedule-day-${day}`);
}

beforeEach(() => {
    mockNavigate.mockReset();
    mockParams = { id: 'b-1' };
    api.mockReset();
    rpc.mockReset();
    getSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
    emptyTables();
});

describe('reschedule rules', () => {
    test('opening day: the booking day when S says it is open, else the next day not known to be closed', () => {
        const days = ['d0', 'd1', 'd2', 'd3', 'd4'];
        const counts = new Map<string, DayCount>([
            ['d0', { state: 'open', count: 3, window: null }],
            ['d1', { state: 'full', count: 0, window: null }],
            ['d2', { state: 'off', count: 0, window: null }],
        ]);
        const works = () => true;
        expect(rescheduleOpeningDay(days, 'd0', counts, works)).toBe('d0');
        // d2 is off; d3 is past S's answer, so the work schedule decides.
        expect(rescheduleOpeningDay(days, 'd1', counts, works)).toBe('d3');
        expect(rescheduleOpeningDay(days, 'd1', counts, (day) => day !== 'd3')).toBe('d4');
        expect(rescheduleOpeningDay(days, 'd1', null, works)).toBe('d1');
        expect(rescheduleNearestDay(days, 'd1', counts)).toBeNull();
        expect(rescheduleNearestDay(days, 'd-', counts)).toBe('d0');
        expect(rescheduleNearestDay(days, 'd0', null)).toBeNull();
    });
});

describe('«Перенести запись» (§5.6)', () => {
    test('the ribbon has S counts for the booking\'s master, branch and services; the day moves to free time; the live count wins', async () => {
        serve(upcoming, [
            { day: D0, state: 'open', count: 4 },
            { day: D2, state: 'off', count: 0 },
            { day: D3, state: 'open', count: 9 },
        ]);
        slotsEveryDay();
        withClient(<BookingDetailsScreen />);
        await openSheet();

        await waitFor(() => expect(api).toHaveBeenCalledWith(
            `/public/availability/days?branch=br-1&service=sv-1&service=sv-2&staff=st-1&from=${D0}&days=14`,
            { skipAuth: true },
        ));
        // The booking's day became a day off: the sheet opens on the next day with free time.
        await waitFor(() => expect(rpc).toHaveBeenCalledWith('client_booking_move_starts', { p_booking_id: 'b-1', p_day: D3 }));
        expect(rpc).not.toHaveBeenCalledWith('client_booking_move_starts', expect.objectContaining({ p_day: D2 }));
        expect(await screen.findByText('12:00')).toBeTruthy();
        expect(screen.getByTestId('reschedule-day-heading').props.children).toBe(dayHeading(D3, 'ru'));
        expect(screen.getByTestId('reschedule-day-count').props.children).toBe('2 варианта');
        expect(screen.getByTestId('reschedule-month').props.children).toBe(monthCaption(DAYS, 'ru'));
        // S said 9 for the chosen day, the grid has 2: the ribbon says 2.
        expect(chip(D3).props.accessibilityLabel).toMatch(/, 2 варианта времени$/);
        expect(chip(D0).props.accessibilityLabel).toMatch(/, 4 варианта времени$/);
        expect(chip(D2).props.accessibilityLabel).toMatch(/выходной$/);
        expect(chip(D2).props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));

        // The rows are Утро / День; the move itself is the existing POST.
        expect(screen.getByText('День')).toBeTruthy();
        fireEvent.press(screen.getByText('15:00'));
        fireEvent.press(screen.getByTestId('reschedule-confirm'));
        await waitFor(() => expect(api).toHaveBeenCalledWith('/api/bookings/b-1/reschedule', expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ start_at: bishkek(D3, 15) }),
        })));
    });

    test('«full» on the booking\'s own day counts the booking itself: the sheet opens there and asks (B-047)', async () => {
        serve(upcoming, [{ day: D2, state: 'full', count: 0 }, { day: D3, state: 'open', count: 9 }]);
        slotsEveryDay((day) => (day === D2 ? [15] : [12]));
        withClient(<BookingDetailsScreen />);
        await openSheet();

        expect(await screen.findByText('15:00')).toBeTruthy();
        expect(rpc).toHaveBeenCalledWith('client_booking_move_starts', { p_booking_id: 'b-1', p_day: D2 });
        expect(screen.getByTestId('reschedule-day-heading').props.children).toBe(dayHeading(D2, 'ru'));
        expect(chip(D2).props.accessibilityLabel).toMatch(/, 1 вариант времени$/);
        expect(chip(D2).props.accessibilityState).toEqual(expect.objectContaining({ disabled: false }));
    });

    test('S unavailable (503): no bars, the booking\'s day and the slots as before', async () => {
        serve(upcoming, 'unavailable');
        slotsEveryDay();
        withClient(<BookingDetailsScreen />);
        await openSheet();

        await waitFor(() => expect(rpc).toHaveBeenCalledWith('client_booking_move_starts', expect.objectContaining({ p_day: D2 })));
        expect(await screen.findByText('12:00')).toBeTruthy();
        expect(screen.queryByTestId('reschedule-error-retry')).toBeNull();
        // Only the chosen day knows its count (the live one); the others have plain labels.
        expect(chip(D2).props.accessibilityLabel).toMatch(/, 2 варианта времени$/);
        expect(chip(D3).props.accessibilityLabel).not.toMatch(/вариант/);
        expect(chip(D3).props.accessibilityState).toEqual(expect.objectContaining({ disabled: false }));
    });

    test('no service ids (an older server): S is not asked, the sheet still works', async () => {
        serve({ ...upcoming, service_ids: undefined }, [{ day: D2, state: 'open', count: 2 }]);
        slotsEveryDay();
        withClient(<BookingDetailsScreen />);
        await openSheet();

        expect(await screen.findByText('12:00')).toBeTruthy();
        expect(api).not.toHaveBeenCalledWith(expect.stringContaining('/public/availability/days'), expect.anything());
    });

    test('an empty day offers «Ближайшее: …» from the counts; it moves the ribbon there', async () => {
        serve(upcoming, [
            { day: D2, state: 'open', count: 3 },
            { day: D3, state: 'full', count: 0 },
            { day: D4, state: 'open', count: 5 },
        ]);
        // S was 30 s old: the booking's day has nothing any more.
        slotsEveryDay((day) => (day === D2 ? [] : [12, 15]));
        withClient(<BookingDetailsScreen />);
        await openSheet();

        const empty = await screen.findByTestId('reschedule-empty');
        expect(within(empty).getByText('На этот день свободного времени нет. Выберите другой день.')).toBeTruthy();
        fireEvent.press(within(empty).getByTestId('reschedule-nearest'));
        await waitFor(() => expect(rpc).toHaveBeenCalledWith('client_booking_move_starts', expect.objectContaining({ p_day: D4 })));
        expect(await screen.findByText('15:00')).toBeTruthy();
    });

    test('slots that fail to load: an error with «Повторить» in place of the grid, the ribbon stays', async () => {
        serve(upcoming, 'unavailable');
        rpc.mockResolvedValue({ data: null, error: new Error('boom') });
        withClient(<BookingDetailsScreen />);
        await openSheet();

        expect(await screen.findByTestId('reschedule-error-retry')).toBeTruthy();
        expect(screen.getByText('Не удалось загрузить свободное время.')).toBeTruthy();
        expect(chip(D3)).toBeTruthy();
        slotsEveryDay();
        fireEvent.press(screen.getByTestId('reschedule-error-retry'));
        expect(await screen.findByText('12:00')).toBeTruthy();
    });

    test('in Kyrgyz: title, month, day heading and the count', async () => {
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => (key === LOCALE_STORAGE_KEY ? 'ky' : null));
        serve(upcoming, [{ day: D2, state: 'open', count: 2 }]);
        slotsEveryDay();
        try {
            render(
                <QueryClientProvider client={createTestQueryClient()}>
                    <LanguageProvider><BookingDetailsScreen /></LanguageProvider>
                </QueryClientProvider>,
            );
            fireEvent.press(await screen.findByText('Жазылууну жылдыруу', {}, { timeout: 5000 }));
            expect(await screen.findByText('Чебер, филиал жана кызматтар ошол эле бойдон калат.')).toBeTruthy();
            expect(await screen.findByText('12:00')).toBeTruthy();
            expect(screen.getByTestId('reschedule-day-heading').props.children).toBe(dayHeading(D2, 'ky'));
            expect(screen.getByTestId('reschedule-month').props.children).toBe(monthCaption(DAYS, 'ky'));
            expect(screen.getByTestId('reschedule-day-count').props.children).toBe('2 бош убакыт');
            expect(screen.getByText('Күндүз')).toBeTruthy();
        } finally {
            (SecureStore.getItemAsync as jest.Mock).mockReset();
            setRequestLocale('ru');
        }
    });
});

describe('details (§5.6): C type and where repeat leads', () => {
    test('date in `display`, time in `time`, services in `bodyMedium`', async () => {
        serve(upcoming, 'unavailable');
        withClient(<BookingDetailsScreen />);

        const hero = await screen.findByTestId('booking-details-hero', {}, { timeout: 5000 });
        const time = within(hero).getByText('16:00–17:00');
        expect(StyleSheet.flatten(time.props.style)).toEqual(expect.objectContaining({ fontSize: typeScale.time.fontSize, fontWeight: '600' }));
        expect(StyleSheet.flatten(within(hero).getByText('Стрижка').props.style)).toEqual(expect.objectContaining({ fontSize: 15, fontWeight: '500' }));
    });

    test('«Записаться снова» of a completed visit opens «Время» through the flow entry with the preset', async () => {
        serve({
            ...upcoming,
            start_at: '2020-01-01T10:00:00Z',
            end_at: '2020-01-01T11:00:00Z',
            status: 'paid',
            rebook: { action: 'slots', preset: { branch_id: 'br-1', staff_id: 'st-1', service_ids: ['sv-1', 'sv-2'] } },
        }, 'unavailable');
        withClient(<BookingDetailsScreen />);

        fireEvent.press(await screen.findByText('Записаться снова', {}, { timeout: 5000 }));
        expect(mockNavigate).toHaveBeenCalledWith('Booking', {
            slug: 'ala-too', previewName: 'Салон Ала-Тоо', branch: 'br-1', staff: 'st-1', service: ['sv-1', 'sv-2'], rebook: '1',
        });
    });

    test('«Повторить запись» of a cancelled visit: the salon page with the branch and the visit\'s services ticked', async () => {
        serve({ ...upcoming, status: 'cancelled' }, 'unavailable');
        withClient(<BookingDetailsScreen />);

        const repeat = await screen.findByText('Повторить запись', {}, { timeout: 5000 });
        fireEvent.press(repeat);
        expect(mockNavigate).toHaveBeenLastCalledWith('Business', {
            slug: 'ala-too', previewName: 'Салон Ала-Тоо', branch: 'br-1', service: ['sv-1', 'sv-2'],
        });
        // The ids come from the details answer, not from a read of the booking's own rows.
        expect(from).not.toHaveBeenCalledWith('bookings');
    });

    test('a booking that fails to load: an error with a retry, not «not found»', async () => {
        api.mockRejectedValue(Object.assign(new Error('Server error'), { status: 500 }));
        withClient(<BookingDetailsScreen />);

        expect(await screen.findByTestId('booking-details-error-retry', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Запись не найдена')).toBeNull();
    });
});

describe('«Вы записаны» (§5.5)', () => {
    test('the visit in `time`, salon · master in `caption`', async () => {
        mockParams = { id: 'b-1', when: 'Ср, 9 декабря • 14:00–15:00', salon: 'Салон Ала-Тоо', master: 'Айбек Асанов' };
        serve(upcoming, 'unavailable');
        withClient(<BookingDoneScreen />);

        const when = await screen.findByTestId('booking-done-when');
        expect(when.props.children).toBe('Ср, 9 декабря • 14:00–15:00');
        expect(StyleSheet.flatten(when.props.style)).toEqual(expect.objectContaining({ fontSize: 20, fontWeight: '600' }));
        const meta = screen.getByTestId('booking-done-meta');
        expect(meta.props.children).toBe('Салон Ала-Тоо · Айбек Асанов');
        expect(StyleSheet.flatten(meta.props.style)).toEqual(expect.objectContaining({ fontSize: typeScale.caption.fontSize }));
        expect(screen.getByText('Вы записаны')).toBeTruthy();
    });

    test('where, for how much, and into the calendar of the phone', async () => {
        const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
        mockParams = { id: 'b-1', when: 'Ср, 9 декабря • 14:00–15:00', salon: 'Салон Ала-Тоо', master: 'Айбек Асанов' };
        serve({ ...upcoming, branch: { name: 'Центр', address: 'Кыргызстан, Бишкек, улица Чуй, 1' } }, 'unavailable');
        withClient(<BookingDoneScreen />);

        expect((await screen.findByTestId('booking-done-address', {}, { timeout: 5000 })).props.children).toBe('улица Чуй, 1');
        expect(screen.getByTestId('booking-done-price').props.children).toBe('Стоимость: 1000–1500 сом');
        fireEvent.press(screen.getByText('Добавить в календарь'));
        expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/\/api\/bookings\/b-1\/calendar$/));
        openURL.mockRestore();
    });

    test('several services: the price of all of them', async () => {
        mockParams = { id: 'b-1', when: 'Ср, 9 декабря • 14:00–15:00', salon: 'Салон Ала-Тоо', master: 'Айбек Асанов' };
        serve({ ...upcoming, services: [{ name_ru: 'Стрижка', price_from: 1000, price_to: 1500 }, { name_ru: 'Укладка', price_from: 300, price_to: 300 }] }, 'unavailable');
        withClient(<BookingDoneScreen />);
        expect((await screen.findByTestId('booking-done-price', {}, { timeout: 5000 })).props.children).toBe('Стоимость: 1300–1800 сом');
    });
});

describe('«Вы записаны»: the reminders', () => {
    beforeEach(() => {
        getUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'client@example.com', phone: null } }, error: null });
        mockParams = { id: 'b-1', when: 'Ср, 9 декабря • 14:00–15:00', salon: 'Салон Ала-Тоо', master: 'Айбек Асанов' };
        serve(upcoming, 'unavailable');
    });

    test('whoever has no notifications on this phone switches them on here, and the offer is gone', async () => {
        jest.mocked(canOfferPush).mockResolvedValueOnce(true);
        withClient(<BookingDoneScreen />);

        fireEvent.press(await screen.findByTestId('booking-done-push-on', {}, { timeout: 5000 }));
        await waitFor(() => expect(enablePushNotifications).toHaveBeenCalledWith('user-1'));
        await waitFor(() => expect(screen.queryByTestId('booking-done-push')).toBeNull());
    });

    test('nobody else is asked', async () => {
        withClient(<BookingDoneScreen />);

        await waitFor(() => expect(canOfferPush).toHaveBeenCalledWith('user-1'));
        expect(await screen.findByTestId('booking-done-status', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByTestId('booking-done-push')).toBeNull();
    });
});

describe('«Мои записи» (§5.7)', () => {
    beforeEach(() => {
        getUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'client@example.com', phone: null } }, error: null });
    });

    test('a failed list: the error with «Повторить» in place of the rows, the rest of the screen stays', async () => {
        api.mockImplementation(async (endpoint: string) => {
            if (String(endpoint).startsWith('/mobile/bookings')) throw Object.assign(new Error('Server error'), { status: 500 });
            return { ok: true, data: [] } as never;
        });
        withClient(<CabinetScreen />);

        expect(await screen.findByText('Список записей временно недоступен. Нажмите «Повторить», когда соединение восстановится.', {}, { timeout: 5000 })).toBeTruthy();
        expect(screen.queryByText('Записей пока нет')).toBeNull();
        expect(screen.getByRole('tab', { name: 'Предстоящие записи' })).toBeTruthy();
        expect(screen.getByText('Выйти из аккаунта')).toBeTruthy();
    });

    test('the next visit: time in `headline` tabular, the label is not upper case; the segmented control marks the chosen tab', async () => {
        api.mockImplementation(async (endpoint: string) => (String(endpoint).startsWith('/mobile/bookings')
            ? { ok: true, data: [{ ...upcoming, id: 'n-1', start_at: '2099-12-02T14:00:00Z', end_at: '2099-12-02T14:30:00Z' }], page: { offset: 0, limit: 50, has_more: false, next_offset: null } }
            : { ok: true, data: [] }) as never);
        withClient(<CabinetScreen />);

        const card = await screen.findByTestId('cabinet-next-visit', {}, { timeout: 5000 });
        const label = within(card).getByText('Следующий визит');
        expect(StyleSheet.flatten(label.props.style).textTransform).toBeUndefined();
        const when = within(card).getByText(/20:00–20:30$/);
        expect(StyleSheet.flatten(when.props.style)).toEqual(expect.objectContaining({ fontSize: 17, fontVariant: ['tabular-nums'] }));
        expect(screen.getByRole('tab', { name: 'Предстоящие записи' }).props.accessibilityState).toEqual({ selected: true });
    });
});
