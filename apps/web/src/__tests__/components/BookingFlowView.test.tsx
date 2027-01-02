/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { addDays } from 'date-fns';

import type { DayCount, DayCountsInput } from '@/app/b/[slug]/flow/timeStepModel';
import type { Data } from '@/app/b/[slug]/types';
import BookingForm from '@/app/b/[slug]/view';
import { bookingRu } from '@/app/_components/i18n/dictionaries/booking.ru';
import { supabase } from '@/lib/supabaseClient';
import { formatDateInTz } from '@/lib/time';

// The booking flow of direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §4, §5.3, §5.4): services come
// from the salon page; «Время» (chips, the 14-day ribbon with counts, the free times, the summary bar) →
// «Проверка», the only confirmation. A link without services goes to the salon page.

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries');
    const language = { locale: 'ru', t: (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key };
    return { useLanguage: () => language };
});

const mockRouter = { replace: jest.fn(), push: jest.fn(), refresh: jest.fn() };
let mockSearchParams = new URLSearchParams();
jest.mock('next/navigation', () => ({
    useRouter: () => mockRouter,
    useSearchParams: () => mockSearchParams,
    usePathname: () => '/b/test-biz/booking',
}));

jest.mock('@/app/b/[slug]/hooks/useBookingData', () => ({
    useBranchPromotions: () => ({ data: [], error: null }),
    useClientBookings: () => ({ data: 0, isLoading: false, isError: false, refetch: jest.fn() }),
    useServiceStaff: () => ({
        data: [
            { service_id: 'svc-1', staff_id: 'staff-1', is_active: true },
            { service_id: 'svc-1', staff_id: 'staff-2', is_active: true },
            { service_id: 'svc-3', staff_id: 'staff-3', is_active: true },
            { service_id: 'svc-4', staff_id: 'staff-3', is_active: true },
        ],
        isLoading: false, isError: false, isFetching: false, error: null, refetch: jest.fn(),
    }),
}));
// S4 day counts (package S): open days by default; a test can change them or make the read fail.
let mockCounts: Record<string, DayCount> | 'failed' = {};
const mockDayCountsCalls: Array<DayCountsInput | null> = [];
jest.mock('@/app/b/[slug]/hooks/useDayCounts', () => ({
    useDayCounts: (input: DayCountsInput | null) => {
        mockDayCountsCalls.push(input);
        const key = input ? JSON.stringify([input.branchId, [...input.serviceIds].sort(), input.staffId, input.from]) : null;
        if (!input) return { counts: null, loading: false, failed: false, key };
        if (mockCounts === 'failed') return { counts: null, loading: false, failed: true, key };
        return { counts: new Map(Object.entries(mockCounts)), loading: false, failed: false, key };
    },
}));
jest.mock('@/app/b/[slug]/hooks/useTemporaryTransfers', () => ({
    useTemporaryTransfers: () => ({ temporaryTransfers: [], workingLocations: undefined, loading: false, error: null }),
}));
jest.mock('@/app/b/[slug]/hooks/useBookingViewerMeta', () => ({ useBookingViewerMeta: () => ({ isAuthed: true }) }));
const mockCreateBooking = jest.fn();
let mockPhoneRequired: (() => void) | undefined;
/** The request went out, and then: the visit is booked; the page of the visit opens next. */
let mockSent: (() => void) | undefined;
let mockBooked: (() => void) | undefined;
let mockTaken: (() => void) | undefined;
jest.mock('@/app/b/[slug]/hooks/useBookingCreation', () => ({
    useBookingCreation: (params: { onPhoneRequired?: () => void; onBookingSent?: () => void; onBookingCreated?: () => void; onSlotUnavailable?: () => void }) => {
        mockPhoneRequired = params.onPhoneRequired;
        mockSent = params.onBookingSent;
        mockBooked = params.onBookingCreated;
        mockTaken = params.onSlotUnavailable;
        return { createBooking: mockCreateBooking, loading: false };
    },
}));
jest.mock('@/lib/analyticsTrackEvent', () => ({ trackBookingFlowStep: jest.fn() }));
jest.mock('@/lib/funnelEvents', () => ({ getSessionId: () => 'test-session', trackFunnelEvent: jest.fn() }));
jest.mock('@/lib/performance', () => ({ measurePerformance: (_name: string, run: () => Promise<unknown>) => run() }));
jest.mock('@/lib/log', () => ({
    logDebug: jest.fn(), logWarn: jest.fn(), logError: jest.fn(), maskToken: (v: string) => v, maskUrl: (v: string) => v,
}));
// What is known about the client's number: a profile row, or null for a read that failed.
let mockProfile: { phone: string | null; whatsapp_phone?: string | null; whatsapp_verified?: boolean } | null = { phone: '+996555000222' };
jest.mock('@/lib/supabaseClient', () => ({
    supabase: { rpc: jest.fn(), from: jest.fn(), auth: { getSession: async () => ({ data: { session: { user: { id: 'client-1', phone: '' } } } }) } },
}));

const rpc = supabase.rpc as jest.Mock;
const from = supabase.from as jest.Mock;

const data: Data = {
    biz: { id: 'biz-1', slug: 'test-biz', name: 'Салон', address: 'Адрес', phones: ['+996 555 000 111'], review_avg: null, review_count: 0, tz: 'Asia/Bishkek' },
    branches: [
        { id: 'branch-1', name: 'Центр', review_avg: null, review_count: 0 },
        { id: 'branch-2', name: 'Юг', review_avg: null, review_count: 0 },
    ],
    services: [
        { id: 'svc-1', name_ru: 'Стрижка', duration_min: 60, price_from: 500, branch_id: 'branch-1' },
        { id: 'svc-2', name_ru: 'Никто не делает', duration_min: 30, branch_id: 'branch-1' },
        { id: 'svc-3', name_ru: 'Маникюр', duration_min: 45, branch_id: 'branch-2' },
        { id: 'svc-4', name_ru: 'Стрижка', duration_min: 60, price_from: 450, branch_id: 'branch-2' },
    ],
    staff: [
        { id: 'staff-1', full_name: 'Айбек', branch_id: 'branch-1', review_avg: null, review_count: 0 },
        { id: 'staff-2', full_name: 'Нурлан', branch_id: 'branch-1', review_avg: null, review_count: 0 },
        { id: 'staff-3', full_name: 'Айгуль', branch_id: 'branch-2', review_avg: null, review_count: 0 },
    ],
};
const tz = 'Asia/Bishkek';
const dayAt = (offset: number) => formatDateInTz(addDays(new Date(), offset), tz);
const today = dayAt(0);
const tomorrow = dayAt(1);

/** Free time at 11:00 Bishkek: Айбек and Нурлан are free, the database gives «Любой мастер» the less booked one. */
function freeAt11(days: string[] = [], anyMaster: string | null = 'staff-1') {
    rpc.mockImplementation(async (name: string, args: { p_day: string; p_staff_id?: string | null }) => {
        const open = days.length === 0 || days.includes(args.p_day);
        const slot = (staffId: string) => ({ staff_id: staffId, branch_id: 'branch-1', start_at: `${args.p_day}T05:00:00Z`, end_at: `${args.p_day}T06:00:00Z` });
        if (name === 'get_free_slots_any_master_v1') return { data: open && anyMaster ? [slot(anyMaster)] : [], error: null };
        return { data: open ? [slot(args.p_staff_id ?? 'staff-1')] : [], error: null };
    });
}

function lastUrl(): URLSearchParams {
    const calls = mockRouter.replace.mock.calls.filter(([href]) => String(href).startsWith('/b/test-biz/booking?'));
    return new URLSearchParams(String(calls[calls.length - 1]?.[0] ?? '').split('?')[1] ?? '');
}

const title = () => screen.getByTestId('booking-step-title').textContent;
/** The client was on another tab: the free times are read again (once in two seconds at most). */
let returns = 0;
function comeBack() {
    returns += 1;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + returns * 3000);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    clock.mockRestore();
}
const open = (count: number): DayCount => ({ state: 'open', count, window: { start: '09:00', end: '21:00' } });
const full: DayCount = { state: 'full', count: 0, window: { start: '09:00', end: '21:00' } };

function openLink(query: string) {
    mockSearchParams = new URLSearchParams(query);
    return render(<BookingForm data={data} />);
}

beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    mockSearchParams = new URLSearchParams();
    mockDayCountsCalls.length = 0;
    // Today is booked out, tomorrow has free time, the rest is open.
    mockCounts = Object.fromEntries(Array.from({ length: 14 }, (_, index) => [dayAt(index), index === 0 ? full : open(index === 1 ? 1 : 3)]));
    freeAt11();
    mockProfile = { phone: '+996555000222' };
    from.mockImplementation(() => {
        const query: Record<string, jest.Mock> = {};
        for (const name of ['select', 'eq', 'in', 'not', 'gte', 'order']) query[name] = jest.fn(() => query);
        query.maybeSingle = jest.fn(async () => (mockProfile ? { data: mockProfile, error: null } : { data: null, error: new Error('down') }));
        query.lte = jest.fn(async () => ({ data: [], error: null }));
        return query;
    });
});

test('a link without services goes to the salon page', async () => {
    openLink('step=4&staff=any&branch=branch-1');
    expect(screen.getByTestId('booking-redirect')).toBeTruthy();
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/b/test-biz?branch=branch-1#services'));
    expect(screen.queryByTestId('booking-step-title')).toBeNull();
});

test('a link to a branch that has closed goes to the salon page and does not wait for ever (B-122)', async () => {
    openLink('branch=branch-9&service=svc-9');
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/b/test-biz#services'));
    expect(screen.queryByTestId('booking-step-title')).toBeNull();
});

test('«Время» → «Проверка» → «Записаться»: one button per time, the summary bar, no other dialog', async () => {
    openLink(`branch=branch-1&service=svc-1&day=${today}`);
    expect(title()).toBe('Время');

    // The chips: services (with the duration), «Любой мастер», the branch.
    const chips = screen.getByTestId('choice-chips');
    expect(within(chips).getAllByRole('button').map((chip) => chip.textContent)).toEqual(['Стрижка 1 ч', 'Любой мастер', 'Центр']);

    // Today is booked out: the ribbon opens on tomorrow, which says its count.
    await waitFor(() => expect(lastUrl().get('day')).toBe(tomorrow));
    // Counts come without a master for «Любой мастер».
    expect(mockDayCountsCalls.some((input) => input?.staffId === null && input.serviceIds.join() === 'svc-1')).toBe(true);
    expect(screen.getByRole('radio', { name: /^Сегодня, .*нет свободного времени$/ }).hasAttribute('disabled')).toBe(true);
    const slots = await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 });
    // Айбек and Нурлан are free at 11:00: one button, named after who serves it.
    expect(slots).toHaveLength(1);
    expect(slots[0].getAttribute('aria-label')).toBe('11:00, мастер Айбек');
    expect(screen.getByTestId('booking-day-count').textContent).toBe('1 вариант');

    expect(screen.queryByTestId('summary-bar')?.getAttribute('data-open')).not.toBe('true');
    fireEvent.click(slots[0]);
    const bar = screen.getByTestId('summary-bar');
    expect(bar.textContent).toMatch(/11:00–12:00/);
    expect(bar.textContent).toContain('Айбек');
    fireEvent.click(screen.getByTestId('booking-next'));

    await waitFor(() => expect(title()).toBe('Проверка'));
    expect(screen.getByTestId('review-master').textContent).toContain('Айбек');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('booking-submit'));
    expect(mockCreateBooking).toHaveBeenCalledTimes(1);
    const [startAt, staffId] = mockCreateBooking.mock.calls[0];
    expect((startAt as Date).toISOString()).toBe(`${tomorrow}T05:00:00.000Z`);
    expect(staffId).toBe('staff-1');
});

test('«Любой мастер»: the chosen time stays when its master changes, and goes away when nobody is free then', async () => {
    openLink(`branch=branch-1&service=svc-1`);
    fireEvent.click((await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 }))[0]);
    expect(screen.getByTestId('summary-bar').textContent).toContain('Айбек');

    // The list is read again: Айбек is busy now, Нурлан is free.
    freeAt11([], 'staff-2');
    comeBack();
    await waitFor(() => expect(screen.getByTestId('summary-bar').textContent).toContain('Нурлан'), { timeout: 5000 });
    expect(screen.getByTestId('time-slot').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('booking-next'));
    await waitFor(() => expect(title()).toBe('Проверка'));
    expect(screen.getByTestId('review-master').textContent).toContain('Нурлан');
    fireEvent.click(screen.getByTestId('booking-submit'));
    expect(mockCreateBooking.mock.calls[0][1]).toBe('staff-2');

    freeAt11([], null);
    comeBack();
    await waitFor(() => expect(title()).toBe('Время'), { timeout: 5000 });
    expect(await screen.findAllByText(bookingRu['booking.error.timeGone'])).toHaveLength(1);
    expect(screen.queryByTestId('summary-bar')?.getAttribute('data-open')).not.toBe('true');
});

test('a booked visit: «Проверка» stays busy until the page of the visit opens; «Назад» of the browser shows the times', async () => {
    openLink(`branch=branch-1&service=svc-1`);
    fireEvent.click((await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 }))[0]);
    fireEvent.click(screen.getByTestId('booking-next'));
    await waitFor(() => expect(title()).toBe('Проверка'));

    act(() => { mockSent?.(); mockBooked?.(); });
    // Read again, the list no longer has the time: this very booking took it.
    freeAt11([], null);
    const reads = rpc.mock.calls.length;
    comeBack();
    await waitFor(() => expect(rpc.mock.calls.length).toBeGreaterThan(reads), { timeout: 5000 });
    await act(async () => undefined);
    expect(title()).toBe('Проверка');
    const submit = screen.getByTestId('booking-submit');
    expect(submit.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(submit);
    expect(mockCreateBooking).not.toHaveBeenCalled();

    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: true }));
    await waitFor(() => expect(title()).toBe('Время'));
    expect(screen.queryByText(bookingRu['booking.error.timeGone'])).toBeNull();
});

test('no answer to the request: the time stays, whatever the list says, until the server refuses it', async () => {
    openLink(`branch=branch-1&service=svc-1`);
    fireEvent.click((await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 }))[0]);
    fireEvent.click(screen.getByTestId('booking-next'));
    await waitFor(() => expect(title()).toBe('Проверка'));
    fireEvent.click(screen.getByTestId('booking-submit'));
    act(() => mockSent?.());

    // The visit may be booked: the list has the time with another master now, and then not at all.
    for (const other of ['staff-2', null]) {
        freeAt11([], other);
        const reads = rpc.mock.calls.length;
        comeBack();
        await waitFor(() => expect(rpc.mock.calls.length).toBeGreaterThan(reads), { timeout: 5000 });
        await act(async () => undefined);
        expect(title()).toBe('Проверка');
        fireEvent.click(screen.getByTestId('booking-submit'));
        expect(mockCreateBooking.mock.calls.at(-1)).toEqual(mockCreateBooking.mock.calls[0]);
    }
    expect(mockCreateBooking).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(bookingRu['booking.error.timeGone'])).toBeNull();

    act(() => mockTaken?.());
    await waitFor(() => expect(title()).toBe('Время'));
});

describe('the number the salon calls', () => {
    const toReview = async () => {
        openLink(`branch=branch-1&service=svc-1`);
        fireEvent.click((await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 }))[0]);
        fireEvent.click(screen.getByTestId('booking-next'));
        await waitFor(() => expect(title()).toBe('Проверка'));
    };
    const field = () => screen.queryByTestId('booking-client-phone') as HTMLInputElement | null;
    const book = () => fireEvent.click(screen.getByTestId('booking-submit'));

    test('a client with a number is not asked', async () => {
        await toReview();
        expect(field()).toBeNull();
        book();
        expect(mockCreateBooking.mock.calls[0][2]).toEqual({ visitorName: undefined, clientPhone: undefined, clientNote: undefined });
    });

    test('a client without one gives it before the booking', async () => {
        mockProfile = { phone: null, whatsapp_phone: '+996700000002', whatsapp_verified: false };
        await toReview();
        expect(field()?.value).toBe('');
        book();
        expect(await screen.findByText(bookingRu['booking.error.clientPhoneRequired'])).toBeTruthy();
        expect(document.activeElement).toBe(field());
        fireEvent.change(field()!, { target: { value: '55512' } });
        expect(screen.queryByText(bookingRu['booking.error.clientPhoneRequired'])).toBeNull();
        book();
        expect(await screen.findByText(bookingRu['booking.guest.phoneInvalid'])).toBeTruthy();
        expect(mockCreateBooking).not.toHaveBeenCalled();
        fireEvent.change(field()!, { target: { value: '555 123 456' } });
        book();
        expect(mockCreateBooking).toHaveBeenCalledTimes(1);
        expect(mockCreateBooking.mock.calls[0][2]).toMatchObject({ clientPhone: '+996555123456' });
    });

    test('a confirmed WhatsApp number is already there: one press books', async () => {
        mockProfile = { phone: null, whatsapp_phone: '+996700000002', whatsapp_verified: true };
        await toReview();
        expect(field()?.value).toBe('700 000 002');
        book();
        expect(mockCreateBooking.mock.calls[0][2]).toMatchObject({ clientPhone: '+996700000002' });
    });

    test('the wish: opened by the client, goes with the booking, stays when they look back at the time, and can be taken out', async () => {
        await toReview();
        expect(screen.getByTestId('review-note').textContent).toContain(bookingRu['booking.review.noteNone']);
        fireEvent.click(screen.getByRole('button', { name: bookingRu['booking.review.noteAddLabel'] }));
        fireEvent.change(screen.getByTestId('booking-client-note'), { target: { value: '  Длинные волосы ' } });
        fireEvent.click(within(screen.getByTestId('review-when')).getByRole('button'));
        await waitFor(() => expect(title()).not.toBe('Проверка'));
        fireEvent.click(screen.getByTestId('booking-next'));
        await waitFor(() => expect(title()).toBe('Проверка'));
        expect((screen.getByTestId('booking-client-note') as HTMLTextAreaElement).value).toBe('  Длинные волосы ');
        book();
        expect(mockCreateBooking.mock.calls[0][2]).toMatchObject({ clientNote: 'Длинные волосы' });
        fireEvent.click(screen.getByRole('button', { name: bookingRu['booking.review.noteRemoveLabel'] }));
        expect(screen.queryByTestId('booking-client-note')).toBeNull();
        book();
        expect(mockCreateBooking.mock.calls[1][2].clientNote).toBeUndefined();
    });

    test('a failed read stops nobody; the refusal of the server opens the field', async () => {
        mockProfile = null;
        await toReview();
        expect(field()).toBeNull();
        book();
        expect(mockCreateBooking).toHaveBeenCalledTimes(1);
        act(() => mockPhoneRequired?.());
        expect(document.activeElement).toBe(field());
        expect(screen.getByText(bookingRu['booking.error.clientPhoneRequired'])).toBeTruthy();
    });
});

test('the master sheet: «Любой мастер» first, a master narrows the counts and the free times', async () => {
    openLink(`branch=branch-1&service=svc-1`);
    await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 });
    fireEvent.click(within(screen.getByTestId('choice-chips')).getByRole('button', { name: /Выбрать мастера/ }));
    const sheet = await screen.findByTestId('booking-master-sheet');
    expect(within(sheet).getAllByRole('radio').map((row) => row.getAttribute('aria-label'))).toEqual([
        'Любой мастер, Покажем всё свободное время', 'Айбек', 'Нурлан',
    ]);
    expect(within(sheet).getByTestId('master-card-any').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Нурлан' }));

    await waitFor(() => expect(lastUrl().get('staff')).toBe('staff-2'));
    expect(mockDayCountsCalls.some((input) => input?.staffId === 'staff-2')).toBe(true);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('get_free_slots_service_day_v2', expect.objectContaining({ p_staff_id: 'staff-2' })));
    expect(within(screen.getByTestId('choice-chips')).getAllByRole('button')[1].textContent).toBe('Нурлан');
});

test('a master who does not do the chosen service falls back to «Любой мастер»', async () => {
    openLink(`branch=branch-1&service=svc-1&staff=staff-3`);
    await waitFor(() => expect(lastUrl().get('staff')).toBe('any'));
    expect(within(screen.getByTestId('choice-chips')).getAllByRole('button')[1].textContent).toBe('Любой мастер');
});

test('«Изменить» on «Проверка»: Когда → «Время», Мастер → the sheet, Где → the branch sheet, Услуга → the salon page', async () => {
    openLink(`branch=branch-1&service=svc-1`);
    const toReview = async () => {
        fireEvent.click((await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 }))[0]);
        fireEvent.click(screen.getByTestId('booking-next'));
        await waitFor(() => expect(title()).toBe('Проверка'));
    };
    await toReview();
    fireEvent.click(screen.getByRole('button', { name: 'Изменить: Когда' }));
    expect(title()).toBe('Время');
    // The chosen time is kept.
    expect(screen.getAllByTestId('time-slot')[0].getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByTestId('booking-next'));
    await waitFor(() => expect(title()).toBe('Проверка'));
    fireEvent.click(screen.getByRole('button', { name: 'Изменить: Мастер' }));
    expect(title()).toBe('Время');
    expect(await screen.findByTestId('booking-master-sheet')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('booking-master-sheet')).toBeNull());

    fireEvent.click(screen.getByTestId('booking-next'));
    await waitFor(() => expect(title()).toBe('Проверка'));
    fireEvent.click(screen.getByRole('button', { name: 'Изменить: Где' }));
    expect(title()).toBe('Время');
    expect(await screen.findByTestId('booking-branch-sheet')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('booking-branch-sheet')).toBeNull());

    fireEvent.click(screen.getByTestId('booking-next'));
    await waitFor(() => expect(title()).toBe('Проверка'));
    fireEvent.click(screen.getByRole('button', { name: /Изменить: Услуга/ }));
    expect(mockRouter.push).toHaveBeenCalledWith(`/b/test-biz?branch=branch-1&service=svc-1&d=${tomorrow}`);
});

test('the branch sheet offers the branches with the same services and carries them over', async () => {
    openLink(`branch=branch-1&service=svc-1`);
    await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 });
    fireEvent.click(within(screen.getByTestId('choice-chips')).getByRole('button', { name: /Выбрать филиал/ }));
    const sheet = await screen.findByTestId('booking-branch-sheet');
    expect(within(sheet).getAllByTestId('branch-option').map((node) => node.textContent)).toEqual(['Центр', 'Юг']);
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Юг' }));
    await waitFor(() => expect(lastUrl().get('branch')).toBe('branch-2'));
    expect(lastUrl().getAll('service')).toEqual(['svc-4']);
});

test('nothing in two weeks: «Любой мастер» offers the salon phone, a master offers another master', async () => {
    mockCounts = Object.fromEntries(Array.from({ length: 14 }, (_, index) => [dayAt(index), full]));
    rpc.mockResolvedValue({ data: [], error: null });
    const view = openLink(`branch=branch-1&service=svc-1`);
    expect((await screen.findByTestId('booking-none-soon')).textContent).toContain('На 2 недели вперёд мест нет');
    expect(screen.getByTestId('booking-call-salon').getAttribute('href')).toBe('tel:+996555000111');
    view.unmount();

    openLink(`branch=branch-1&service=svc-1&staff=staff-1`);
    fireEvent.click(await screen.findByTestId('booking-other-master'));
    expect(await screen.findByTestId('booking-master-sheet')).toBeTruthy();
});

test('«Ещё» adds two weeks at a time up to the last day of booking; a later day is carried with its weeks (W-022)', async () => {
    mockCounts = Object.fromEntries(Array.from({ length: 28 }, (_, index) => [dayAt(index), index === 20 ? open(4) : full]));
    rpc.mockResolvedValue({ data: [], error: null });
    const view = openLink(`branch=branch-1&service=svc-1`);
    fireEvent.click(await screen.findByTestId('booking-more-days-empty'));
    const days = () => within(screen.getByTestId('day-strip')).getAllByRole('radio');
    await waitFor(() => expect(days()).toHaveLength(28));
    expect(mockDayCountsCalls.at(-1)).toEqual(expect.objectContaining({ from: dayAt(0), days: 28 }));
    fireEvent.click(await screen.findByTestId('booking-nearest-day'));
    await waitFor(() => expect(lastUrl().get('day')).toBe(dayAt(20)));
    for (const length of [42, 56, 61]) {
        fireEvent.click(screen.getByTestId('day-strip-more'));
        await waitFor(() => expect(days()).toHaveLength(length));
    }
    expect(screen.queryByTestId('day-strip-more')).toBeNull();
    view.unmount();

    openLink(`branch=branch-1&service=svc-1&day=${dayAt(20)}`);
    await waitFor(() => expect(days()).toHaveLength(28));
    expect(lastUrl().get('day')).toBe(dayAt(20));
});

test('a closed branch is named with its last day and reason, not as an empty list of times', async () => {
    const closed: DayCount = { state: 'off', count: 0, window: null, closure: { until: dayAt(13), note: 'Ремонт' } };
    mockCounts = Object.fromEntries(Array.from({ length: 14 }, (_, index) => [dayAt(index), closed]));
    freeAt11(['never']);
    openLink(`branch=branch-1&service=svc-1&day=${today}`);
    const banner = await screen.findByTestId('booking-branch-closed');
    expect(banner.textContent).toMatch(/^Филиал закрыт по .+ включительно\. Ремонт$/);
    expect(screen.queryByText('На этот день мест нет')).toBeNull();
    expect(screen.getByRole('radio', { name: /^Сегодня, .*филиал закрыт$/ }).hasAttribute('disabled')).toBe(true);
});

test('an empty day names the nearest day with free time', async () => {
    const later = dayAt(3);
    // S says tomorrow is open, but its time was taken meanwhile; the next open day is in three days.
    mockCounts = Object.fromEntries(Array.from({ length: 14 }, (_, index) => [dayAt(index), index === 1 || index === 3 ? open(2) : full]));
    freeAt11([later]);
    openLink(`branch=branch-1&service=svc-1`);
    const nearest = await screen.findByTestId('booking-nearest-day', undefined, { timeout: 5000 });
    expect(screen.getByTestId('booking-no-slots').textContent).toContain('На этот день мест нет');
    fireEvent.click(nearest);
    await waitFor(() => expect(lastUrl().get('day')).toBe(later));
    expect(await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 })).toHaveLength(1);
});

test('without counts the ribbon still offers the days and the free times', async () => {
    mockCounts = 'failed';
    openLink(`branch=branch-1&service=svc-1&day=${tomorrow}`);
    expect(await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 })).toHaveLength(1);
    // No bars from S; the chosen day says its live count, the other days just their date.
    expect(screen.queryAllByTestId('day-count-bar').length).toBeLessThanOrEqual(1);
    expect(screen.getByRole('radio', { checked: true }).getAttribute('aria-label')).toMatch(/1 вариант времени$/);
});

test('«Назад» on «Время» goes to the salon page with the choice; «×» asks before dropping it', async () => {
    openLink(`branch=branch-1&service=svc-1`);
    await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 });
    fireEvent.click(screen.getByTestId('booking-back'));
    expect(mockRouter.push).toHaveBeenLastCalledWith(`/b/test-biz?branch=branch-1&service=svc-1&d=${tomorrow}`);

    fireEvent.click(screen.getByTestId('booking-close'));
    expect(await screen.findByText('Выйти из записи?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Остаться' }));
    await waitFor(() => expect(screen.queryByText('Выйти из записи?')).toBeNull());
    fireEvent.click(screen.getByTestId('booking-close'));
    fireEvent.click(await screen.findByRole('button', { name: 'Выйти' }));
    expect(mockRouter.push).toHaveBeenLastCalledWith('/b/test-biz');
});

test('an old link to «Услуга» or «Мастер» with services opens «Время»', async () => {
    openLink(`step=2&branch=branch-1&service=svc-1`);
    expect(title()).toBe('Время');
    await waitFor(() => expect(lastUrl().get('step')).toBe('4'));
});
