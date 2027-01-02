/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';

import BookingLayoutClient from '@/app/booking/[id]/BookingLayoutClient';
import { BookingSuccess } from '@/app/booking/[id]/BookingSuccess';
import ClientCabinet from '@/app/cabinet/ClientCabinet';
import RescheduleDialog, { type RescheduleBooking } from '@/app/cabinet/components/RescheduleDialog';
import {
    rescheduleBaseDay,
    rescheduleCountsInput,
    rescheduleNearestDay,
    rescheduleOpeningDay,
} from '@/app/cabinet/components/rescheduleModel';
import { en, ky, ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import type { DayCount } from '@/app/b/[slug]/flow/timeStepModel';
import { postBookingReschedule } from '@/lib/bookingRescheduleClient';
import { supabase } from '@/lib/supabaseClient';

/*
 * Direction C W5 (docs/design/CLIENT_REDESIGN_PLAN.md «W5 status»): «Вы записаны», booking details,
 * «Мои записи» and the reschedule sheet with package S counts, matching the app's M5.
 */

jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('next/navigation', () => ({
    useRouter: () => ({ refresh: jest.fn(), replace: jest.fn() }),
    usePathname: () => '/booking/b-1',
}));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('@/lib/bookingRescheduleClient', () => ({
    ...jest.requireActual('@/lib/bookingRescheduleClient'),
    postBookingReschedule: jest.fn(),
}));
jest.mock('@/app/cabinet/components/ActiveQueueCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/cabinet/components/StaffInvitationsBlock', () => ({ __esModule: true, default: () => null }));
jest.mock('@/app/cabinet/components/MyVisitPackagesBlock', () => ({ __esModule: true, default: () => null }));

const dictionaries = { ru, ky, en } as const;
type Locale = keyof typeof dictionaries;

function setLanguage(locale: Locale) {
    const dictionary = dictionaries[locale] as Record<string, string>;
    jest.mocked(useLanguage).mockReturnValue({
        locale,
        t: (key: string, fallback?: string) => dictionary[key] ?? ru[key as keyof typeof ru] ?? fallback ?? key,
    } as ReturnType<typeof useLanguage>);
}

// Wed 9 Dec 2026, 09:00 in Bishkek; the booking is Fri 11 Dec, 11:00–12:00.
const NOW = new Date('2026-12-09T03:00:00Z');
const BOOKING: RescheduleBooking = {
    id: 'b-1',
    bizId: 'biz-1',
    branchId: 'branch-1',
    staffId: 'staff-1',
    startAt: '2026-12-11T05:00:00Z',
    durationMin: 60,
    timeZone: 'Asia/Bishkek',
    serviceIds: ['svc-b', 'svc-a'],
};

const rpc = supabase.rpc as unknown as jest.Mock;
const fetchMock = jest.fn();

function countsResponse(days: Record<string, Partial<DayCount>>, status = 200) {
    return {
        ok: status === 200,
        status,
        json: async () => ({
            ok: true,
            data: { days: Object.entries(days).map(([day, entry]) => ({ day, state: 'open', count: 0, window: null, ...entry })) },
        }),
    };
}

/** Starts of a day at the given local hours (Bishkek, UTC+6). */
const slotsAt = (day: string, hours: string[]) => hours.map((hour) => new Date(`${day}T${hour}:00+06:00`).toISOString());

function slotsByDay(byDay: Record<string, string[]>) {
    rpc.mockImplementation(async (_name: string, args: { p_day: string }) => ({ data: slotsAt(args.p_day, byDay[args.p_day] ?? []), error: null }));
}

function renderSheet(booking: RescheduleBooking = BOOKING, props: Partial<ComponentProps<typeof RescheduleDialog>> = {}) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onRescheduled = jest.fn();
    render(
        <QueryClientProvider client={client}>
            <RescheduleDialog open onClose={jest.fn()} onRescheduled={onRescheduled} booking={booking} {...props} />
        </QueryClientProvider>,
    );
    return { onRescheduled };
}

const dayButton = (day: string) => document.querySelector<HTMLButtonElement>(`[data-day="${day}"]`)!;
const requestedDays = () => rpc.mock.calls.map(([, args]) => (args as { p_day: string }).p_day);

beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'nextTick'] });
    setLanguage('ru');
    rpc.mockReset();
    fetchMock.mockReset();
    jest.mocked(postBookingReschedule).mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    Element.prototype.scrollIntoView = jest.fn();
});
afterEach(() => jest.useRealTimers());

describe('reschedule rules (M5 deviations 1, 3, 6)', () => {
    const days = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
    const counts = new Map<string, DayCount>([
        ['2026-12-09', { state: 'open', count: 3, window: null }],
        ['2026-12-11', { state: 'full', count: 0, window: null }],
        ['2026-12-12', { state: 'off', count: 0, window: null }],
        ['2026-12-13', { state: 'open', count: 4, window: null }],
    ]);

    test('the base day is the booking day in range, else today', () => {
        expect(rescheduleBaseDay(days, '2026-12-11')).toBe('2026-12-11');
        expect(rescheduleBaseDay(days, '2027-02-01')).toBe('2026-12-09');
    });

    test('opens on the base day when S says it is open (or does not cover it), else the next open day', () => {
        expect(rescheduleOpeningDay(days, '2026-12-09', counts)).toBe('2026-12-09');
        expect(rescheduleOpeningDay(days, '2026-12-11', counts)).toBe('2026-12-13');
        // 10 Dec is outside the answer: not known to be closed.
        expect(rescheduleOpeningDay(days, '2026-12-10', counts)).toBe('2026-12-10');
        expect(rescheduleOpeningDay(days, '2026-12-11', null)).toBe('2026-12-11');
    });

    test('«Ближайшее» is the next day S says is open; without counts there is no guess', () => {
        expect(rescheduleNearestDay(days, '2026-12-11', counts)).toBe('2026-12-13');
        expect(rescheduleNearestDay(days, '2026-12-13', counts)).toBeNull();
        expect(rescheduleNearestDay(days, '2026-12-11', null)).toBeNull();
    });

    test('S4 asks with the sorted service ids, the master and 14 days; no ids = no request', () => {
        expect(rescheduleCountsInput(BOOKING, ['svc-b', 'svc-a', 'svc-b'], '2026-12-09')).toEqual({
            branchId: 'branch-1', serviceIds: ['svc-a', 'svc-b'], staffId: 'staff-1', from: '2026-12-09', days: 14,
        });
        expect(rescheduleCountsInput(BOOKING, [], '2026-12-09')).toBeNull();
    });
});

describe('«Перенести запись» sheet (direction C §5.6)', () => {
    test('asks S4 without cookies and opens on the booking day; the live count wins over S', async () => {
        fetchMock.mockResolvedValue(countsResponse({ '2026-12-11': { count: 5 }, '2026-12-12': { state: 'off' } }));
        slotsByDay({ '2026-12-11': ['10:00', '15:00'] });
        renderSheet();

        await waitFor(() => expect(screen.getByTestId('reschedule-day-count').textContent).toBe('2 варианта'));
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('/api/public/availability/days?branch=branch-1&service=svc-a&service=svc-b&staff=staff-1&from=2026-12-09&days=14');
        expect(init).toEqual(expect.objectContaining({ credentials: 'omit' }));
        // The slot read waited for the counts: no read of today first.
        expect(rpc.mock.calls).toEqual([['client_booking_move_starts', { p_booking_id: 'b-1', p_day: '2026-12-11' }]]);
        expect(screen.getByTestId('reschedule-day-heading').textContent).toBe('Пятница, 11 декабря');
        expect(screen.getByTestId('reschedule-month').textContent).toBe('Декабрь – февраль');
        expect(dayButton('2026-12-11').getAttribute('aria-label')).toBe('Пт, 11 декабря, 2 варианта времени');
        expect(dayButton('2026-12-12').disabled).toBe(true);
        expect(dayButton('2026-12-12').getAttribute('aria-label')).toBe('Сб, 12 декабря, выходной');
        // Days after S's 14 stay possible, without bars.
        expect(dayButton('2027-01-05').disabled).toBe(false);
        expect(screen.getByRole('radiogroup', { name: 'Утро' })).toBeTruthy();
        expect(screen.getByRole('radiogroup', { name: 'День' })).toBeTruthy();
    });

    test('«full» on the booking\'s own day counts the booking itself: the sheet opens there and asks (B-047)', async () => {
        fetchMock.mockResolvedValue(countsResponse({ '2026-12-11': { state: 'full' }, '2026-12-12': { count: 3 } }));
        slotsByDay({ '2026-12-11': ['11:15'], '2026-12-12': ['12:00'] });
        renderSheet();

        await screen.findByRole('radio', { name: '11:15' });
        expect(requestedDays()).toEqual(['2026-12-11']);
        expect(dayButton('2026-12-11').disabled).toBe(false);
        expect(dayButton('2026-12-11').getAttribute('aria-label')).toBe('Пт, 11 декабря, 1 вариант времени');
    });

    test('a booking day that became a day off opens the next open day', async () => {
        fetchMock.mockResolvedValue(countsResponse({ '2026-12-11': { state: 'off' }, '2026-12-12': { state: 'off' }, '2026-12-13': { count: 3 } }));
        slotsByDay({ '2026-12-13': ['12:00'] });
        renderSheet();

        await waitFor(() => expect(screen.getByTestId('reschedule-day-heading').textContent).toBe('Воскресенье, 13 декабря'));
        await waitFor(() => expect(requestedDays()).toEqual(['2026-12-13']));
        expect(dayButton('2026-12-11').getAttribute('aria-label')).toBe('Пт, 11 декабря, выходной');
    });

    test('a chosen time is moved with the unchanged POST', async () => {
        fetchMock.mockResolvedValue(countsResponse({ '2026-12-11': { count: 1 } }));
        slotsByDay({ '2026-12-11': ['16:00'] });
        jest.mocked(postBookingReschedule).mockResolvedValue({ ok: true, startAt: 'x', endAt: 'y' });
        const { onRescheduled } = renderSheet();

        fireEvent.click(await screen.findByRole('radio', { name: '16:00' }));
        fireEvent.click(screen.getByTestId('reschedule-confirm'));

        await waitFor(() => expect(onRescheduled).toHaveBeenCalled());
        expect(postBookingReschedule).toHaveBeenCalledWith('b-1', new Date('2026-12-11T16:00:00+06:00').toISOString());
    });

    test('S failing (503) leaves no bars and never blocks the move', async () => {
        fetchMock.mockResolvedValue(countsResponse({}, 503));
        slotsByDay({ '2026-12-11': ['10:00'] });
        renderSheet();

        await screen.findByRole('radio', { name: '10:00' });
        expect(requestedDays()).toEqual(['2026-12-11']);
        expect(dayButton('2026-12-12').disabled).toBe(false);
        expect(dayButton('2026-12-12').getAttribute('aria-label')).toBe('Сб, 12 декабря');
    });

    test('without service ids S is not asked', async () => {
        slotsByDay({ '2026-12-11': ['10:00'] });
        renderSheet({ ...BOOKING, serviceIds: [] });

        await screen.findByRole('radio', { name: '10:00' });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    test('an empty day offers «Ближайшее» from the counts', async () => {
        // S says open, the grid (booked duration, own time excluded) has nothing: the grid is the truth.
        fetchMock.mockResolvedValue(countsResponse({ '2026-12-11': { count: 1 }, '2026-12-12': { state: 'off' }, '2026-12-13': { count: 2 } }));
        slotsByDay({ '2026-12-13': ['11:00', '14:00'] });
        renderSheet();

        const nearest = await screen.findByTestId('booking-nearest-day');
        expect(screen.getByTestId('reschedule-empty').textContent).toContain(ru['cabinet.bookings.reschedule.empty']);
        expect(nearest.textContent).toBe('Ближайшее: Вс, 13 декабря');
        fireEvent.click(nearest);
        await waitFor(() => expect(screen.getByTestId('reschedule-day-count').textContent).toBe('2 варианта'));
    });

    test('a failed slot read says so and retries', async () => {
        fetchMock.mockResolvedValue(countsResponse({ '2026-12-11': { count: 1 } }));
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
        renderSheet();

        const error = await screen.findByTestId('reschedule-error');
        slotsByDay({ '2026-12-11': ['10:00'] });
        fireEvent.click(within(error).getByRole('button', { name: ru['cabinet.bookings.reschedule.retry'] }));
        await screen.findByRole('radio', { name: '10:00' });
    });

    test('reads in Kyrgyz', async () => {
        setLanguage('ky');
        fetchMock.mockResolvedValue(countsResponse({ '2026-12-11': { count: 1 } }));
        slotsByDay({ '2026-12-11': ['10:00'] });
        renderSheet();

        await screen.findByRole('radio', { name: '10:00' });
        expect(screen.getByRole('dialog', { name: ky['cabinet.bookings.reschedule.title'] })).toBeTruthy();
        expect(screen.getByText(ky['cabinet.bookings.reschedule.description'])).toBeTruthy();
        expect(screen.getByTestId('reschedule-day-heading').textContent).toBe('Жума, 11-декабрь');
        expect(screen.getByRole('button', { name: ky['cabinet.bookings.reschedule.keep'] })).toBeTruthy();
    });
});

describe('«Вы записаны» and booking details in C type', () => {
    const visit = { startAt: new Date('2026-12-11T05:00:00Z'), endAt: new Date('2026-12-11T06:00:00Z') };
    const ids = { bizId: 'biz-1', branchId: 'branch-1', staffId: 'staff-1' };
    function renderDetails(props: Partial<ComponentProps<typeof BookingLayoutClient>> = {}) {
        return render(
            <BookingLayoutClient
                bookingId="b-1"
                services={[
                    { id: 'svc-b', name_ru: 'Маникюр', name_ky: null, name_en: null, duration_min: 45, price_from: 800, price_to: 800 },
                    { id: 'svc-a', name_ru: 'Педикюр', name_ky: null, name_en: null, duration_min: 15, price_from: 200, price_to: 700 },
                ]}
                masterName="Айгуль"
                status="confirmed"
                viewer="client"
                salonName="Салон Ак"
                salonSlug="salon-ak"
                ids={ids}
                {...visit}
                {...props}
            />,
        );
    }

    test('«Вы записаны»: display title, the visit in `time`, salon · master in `caption`', () => {
        render(<BookingSuccess {...visit} status="hold" salonName="Салон Ак" masterName="Айгуль" timeZone="Asia/Bishkek" />);
        expect(screen.getByRole('heading', { name: 'Вы записаны' }).className).toContain('kz-type-display');
        const when = screen.getByTestId('booking-success-when');
        expect(when.textContent).toBe('Пт, 11 декабря • 11:00–12:00');
        expect(when.className).toContain('kz-type-time');
        expect(screen.getByTestId('booking-success-who').className).toContain('kz-type-caption');
    });

    test('details: date in display, time in time, services in bodyMedium, duration and price in body', () => {
        renderDetails();
        expect(screen.getByTestId('booking-hero-date').className).toContain('kz-type-display');
        expect(screen.getByTestId('booking-hero-time').className).toContain('kz-type-time');
        expect(screen.getByTestId('booking-hero-services').className).toContain('kz-type-body-medium');
        const meta = screen.getByTestId('booking-hero-meta');
        expect(meta.className).toContain('kz-type-body');
        expect(meta.textContent).toBe('60 мин · 1000–1500 сом');
    });

    test.each(['cancelled', 'no_show'])('a %s visit repeats on the salon page with its branch and services', (status) => {
        renderDetails({ status });
        const repeat = screen.getByTestId('booking-repeat');
        expect(repeat.textContent).toBe(ru['cabinet.visit.repeat']);
        expect(repeat.getAttribute('href')).toBe('/b/salon-ak?branch=branch-1&service=svc-b&service=svc-a');
        expect(screen.queryByTestId('booking-book-again')).toBeNull();
    });

    test('a completed visit with a review: «Записаться снова» is the ink button, «Изменить отзыв» outline', () => {
        renderDetails({ status: 'paid', startAt: new Date('2026-12-01T05:00:00Z'), endAt: new Date('2026-12-01T06:00:00Z'), review: { id: 'r', rating: 5, comment: null } });
        const actions = screen.getAllByRole('link').concat(screen.getAllByRole('button'));
        const again = screen.getByTestId('booking-book-again');
        const edit = screen.getByTestId('booking-review-open');
        expect(again.getAttribute('href')).toContain('/b/salon-ak/booking?');
        expect(again.compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(edit.textContent).toBe(ru['booking.visit.reviewEdit']);
        expect(actions.length).toBeGreaterThan(1);
    });

    test('guests and staff get no repeat', () => {
        renderDetails({ status: 'cancelled', viewer: 'staff' });
        expect(screen.queryByTestId('booking-repeat')).toBeNull();
    });
});

describe('«Мои записи» (direction C §5.7)', () => {
    const booking = (id: string, status: string, startAt: string) => ({
        id,
        status,
        start_at: startAt,
        end_at: new Date(Date.parse(startAt) + 3_600_000).toISOString(),
        services: { id: 'svc-1', name_ru: 'Стрижка', duration_min: 60 },
        businesses: { id: 'biz-1', name: 'Салон Ак', slug: 'salon-ak', tz: 'Asia/Bishkek' },
    });

    test('next visit: caption label, headline time, bodyMedium service; tabs carry a count badge only when > 0', () => {
        render(
            <ClientCabinet
                userId="u-1"
                upcoming={[booking('b-1', 'confirmed', '2026-12-11T05:00:00Z'), booking('b-2', 'hold', '2026-12-12T05:00:00Z')] as never}
                past={[]}
            />,
        );
        const label = screen.getByRole('heading', { name: ru['cabinet.list.nextVisit'] });
        expect(label.className).toContain('kz-type-caption');
        expect(label.className).not.toContain('uppercase');
        expect(screen.getByTestId('cabinet-next-visit-time').className).toContain('kz-type-headline');
        expect(screen.getByTestId('cabinet-next-visit-service').className).toContain('kz-type-body-medium');

        const upcoming = screen.getByRole('radio', { name: 'Предстоящие · 2' });
        expect(upcoming.getAttribute('aria-checked')).toBe('true');
        expect(upcoming.textContent).toBe('Предстоящие2');
        const past = screen.getByRole('radio', { name: 'История' });
        expect(past.textContent).toBe('История');
    });
});
