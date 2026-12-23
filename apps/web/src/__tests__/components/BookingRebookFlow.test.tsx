/** @jest-environment jsdom */
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { addDays } from 'date-fns';
import type { ReadonlyURLSearchParams } from 'next/navigation';
import { ru } from 'date-fns/locale/ru';

import { findNearestSlotDay, rebookSearchDays } from '@/app/b/[slug]/hooks/useNearestSlotDay';
import { useBookingFlowDerived } from '@/app/b/[slug]/hooks/useBookingFlowDerived';
import { useBookingSelectionState } from '@/app/b/[slug]/hooks/useBookingSelectionState';
import type { Data, Service } from '@/app/b/[slug]/types';
import BookingForm from '@/app/b/[slug]/view';
import { bookingRu } from '@/app/_components/i18n/dictionaries/booking.ru';
import { supabase } from '@/lib/supabaseClient';
import { formatDateInTz } from '@/lib/time';

// «Записаться снова» (docs/REBOOK.md): the form opens on «Время» at the master's nearest free day; a
// master who is gone becomes «Любой мастер» with a notice and the services kept (direction C §4.4).

const mockLanguage = { locale: 'ru', t: (key: string, fallback?: string) => (bookingRu as Record<string, string>)[key] ?? fallback ?? key };
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => mockLanguage }));

const mockRouter = { replace: jest.fn(), push: jest.fn(), refresh: jest.fn() };
let mockSearchParams = new URLSearchParams();
jest.mock('next/navigation', () => ({
    useRouter: () => mockRouter,
    useSearchParams: () => mockSearchParams,
    usePathname: () => '/b/test-biz/booking',
}));

let mockServiceStaffRows = [
    { service_id: 'svc-1', staff_id: 'staff-1', is_active: true },
    { service_id: 'svc-2', staff_id: 'staff-1', is_active: true },
    { service_id: 'svc-1', staff_id: 'staff-2', is_active: true },
    { service_id: 'svc-2', staff_id: 'staff-2', is_active: true },
];
jest.mock('@/app/b/[slug]/hooks/useBookingData', () => ({
    useBranchPromotions: () => ({ data: [], error: null }),
    useClientBookings: () => ({ data: 0, isLoading: false, isError: false, refetch: jest.fn() }),
    useServiceStaff: () => ({ data: mockServiceStaffRows, isLoading: false, isError: false, isFetching: false, error: null, refetch: jest.fn() }),
}));
// Without S counts the master's nearest day is searched day by day, as before package S.
jest.mock('@/app/b/[slug]/hooks/useDayCounts', () => ({
    useDayCounts: (input: unknown) => ({ counts: null, loading: false, failed: !!input, key: input ? JSON.stringify(input) : null }),
}));
jest.mock('@/app/b/[slug]/hooks/useTemporaryTransfers', () => ({
    useTemporaryTransfers: () => ({ temporaryTransfers: [], workingLocations: undefined, loading: false, error: null }),
}));
jest.mock('@/app/b/[slug]/hooks/useBookingViewerMeta', () => ({ useBookingViewerMeta: () => ({ isAuthed: true }) }));
jest.mock('@/lib/analyticsTrackEvent', () => ({ trackBookingFlowStep: jest.fn() }));
jest.mock('@/lib/funnelEvents', () => ({ getSessionId: () => 'test-session', trackFunnelEvent: jest.fn() }));
jest.mock('@/lib/performance', () => ({ measurePerformance: (_name: string, run: () => Promise<unknown>) => run() }));
jest.mock('@/lib/log', () => ({
    logDebug: jest.fn(), logWarn: jest.fn(), logError: jest.fn(), maskToken: (v: string) => v, maskUrl: (v: string) => v,
}));
jest.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: jest.fn(), from: jest.fn() } }));

const rpc = supabase.rpc as jest.Mock;
const from = supabase.from as jest.Mock;

const data: Data = {
    biz: { id: 'biz-1', slug: 'test-biz', name: 'Test business', address: 'Address', phones: [], review_avg: null, review_count: 0, tz: 'Asia/Bishkek', audience: 'all' },
    branches: [{ id: 'branch-1', name: 'Branch one', review_avg: null, review_count: 0 }],
    services: [
        { id: 'svc-1', name_ru: 'Стрижка', duration_min: 60, branch_id: 'branch-1', audience: 'men' },
        { id: 'svc-2', name_ru: 'Борода', duration_min: 30, branch_id: 'branch-1', audience: 'men' },
    ],
    staff: [
        { id: 'staff-1', full_name: 'Айбек', branch_id: 'branch-1', review_avg: null, review_count: 0 },
        { id: 'staff-2', full_name: 'Нурлан', branch_id: 'branch-1', review_avg: null, review_count: 0 },
    ],
    // The client's side is «women»: the men's services from the link must stay (docs/AUDIENCE_SPLIT.md).
    viewerAudience: 'women',
    viewerSignedIn: true,
};
const tz = 'Asia/Bishkek';
const today = formatDateInTz(new Date(), tz);
const inTwoDays = formatDateInTz(addDays(new Date(), 2), tz);

function lastUrl(): URLSearchParams {
    const calls = mockRouter.replace.mock.calls.filter(([href]) => String(href).startsWith('/b/test-biz/booking?'));
    const href = String(calls[calls.length - 1]?.[0] ?? '');
    return new URLSearchParams(href.split('?')[1] ?? '');
}

beforeEach(() => {
    jest.clearAllMocks();
    mockServiceStaffRows = [
        { service_id: 'svc-1', staff_id: 'staff-1', is_active: true },
        { service_id: 'svc-2', staff_id: 'staff-1', is_active: true },
        { service_id: 'svc-1', staff_id: 'staff-2', is_active: true },
        { service_id: 'svc-2', staff_id: 'staff-2', is_active: true },
    ];
    window.localStorage.clear();
    from.mockImplementation(() => {
        const query: Record<string, jest.Mock> = {};
        for (const name of ['select', 'eq', 'not', 'gte']) query[name] = jest.fn(() => query);
        query.lte = jest.fn(async () => ({ data: [], error: null }));
        return query;
    });
});

test('opens the time step on the nearest day with free time of the same master, services kept for the other side', async () => {
    rpc.mockImplementation(async (_name: string, args: { p_day: string }) => ({
        data: args.p_day === inTwoDays
            ? [{ staff_id: 'staff-1', branch_id: 'branch-1', start_at: `${inTwoDays}T05:00:00Z`, end_at: `${inTwoDays}T06:30:00Z` }]
            : [],
        error: null,
    }));
    mockSearchParams = new URLSearchParams('step=4&branch=branch-1&staff=staff-1&service=svc-1&service=svc-2&rebook=1');
    render(<BookingForm data={data} />);

    expect(screen.getByTestId('booking-step-title').textContent).toBe('Время');
    await waitFor(() => expect(lastUrl().get('day')).toBe(inTwoDays), { timeout: 5000 });
    // The complex visit is searched as one block of 90 minutes for this master.
    expect(rpc).toHaveBeenCalledWith('get_free_slots_complex_day_v1', expect.objectContaining({ p_day: today, p_staff_id: 'staff-1', p_duration_min: 90 }));
    const url = lastUrl();
    expect(url.get('step')).toBe('4');
    expect(url.get('staff')).toBe('staff-1');
    expect(url.getAll('service')).toEqual(['svc-1', 'svc-2']);
    expect(await screen.findByText(/Ближайшее свободное время/, undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('Прежний мастер больше не принимает онлайн. Показываем свободное время всех мастеров.')).toBeNull();
});

test('a master who no longer takes online bookings: «Любой мастер» on «Время», services kept, the notice shown', async () => {
    rpc.mockResolvedValue({ data: { slots: [], next_cursor: null }, error: null });
    // staff-9 is not among the active masters of the business any more.
    mockSearchParams = new URLSearchParams('step=4&branch=branch-1&staff=staff-9&service=svc-1&rebook=1');
    render(<BookingForm data={data} />);

    expect(await screen.findByText('Прежний мастер больше не принимает онлайн. Показываем свободное время всех мастеров.')).toBeTruthy();
    expect(screen.getByTestId('booking-step-title').textContent).toBe('Время');
    await waitFor(() => expect(lastUrl().get('staff')).toBe('any'));
    expect(lastUrl().get('step')).toBe('4');
    expect(lastUrl().getAll('service')).toEqual(['svc-1']);
    expect(within(screen.getByTestId('choice-chips')).getAllByRole('button')[1].textContent).toBe('Любой мастер');
});

test('a master who stopped doing a preset service is not kept either', async () => {
    mockServiceStaffRows = [{ service_id: 'svc-1', staff_id: 'staff-2', is_active: true }];
    rpc.mockResolvedValue({ data: [], error: null });
    mockSearchParams = new URLSearchParams('step=4&branch=branch-1&staff=staff-1&service=svc-1&rebook=1');
    render(<BookingForm data={data} />);
    expect(await screen.findByText('Прежний мастер больше не принимает онлайн. Показываем свободное время всех мастеров.')).toBeTruthy();
    // The master sheet offers the masters who do the preset service.
    fireEvent.click(within(screen.getByTestId('choice-chips')).getAllByRole('button')[1]);
    const sheet = await screen.findByTestId('booking-master-sheet');
    expect(within(sheet).getByText('Нурлан')).toBeTruthy();
    expect(within(sheet).queryByText('Айбек')).toBeNull();
});

test('every preset service archived: the salon page instead of an empty form', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    mockSearchParams = new URLSearchParams('step=4&branch=branch-1&staff=staff-1&service=gone&rebook=1');
    render(<BookingForm data={data} />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/b/test-biz?branch=branch-1#services'));
});

describe('nearest day helpers', () => {
    test('rebookSearchDays stays within the booking horizon', () => {
        expect(rebookSearchDays('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
        expect(rebookSearchDays('2026-12-01', '')).toHaveLength(14);
    });

    test('findNearestSlotDay returns the first day in order, skips failures and stops when cancelled', async () => {
        const days = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'];
        expect(await findNearestSlotDay(days, async (d) => d === 'd2' || d === 'd5', undefined, 4)).toBe('d2');
        expect(await findNearestSlotDay(days, async (d) => { if (d === 'd1') throw new Error('x'); return d === 'd6'; }, undefined, 4)).toBe('d6');
        expect(await findNearestSlotDay(days, async () => false)).toBeNull();
        expect(await findNearestSlotDay(days, async () => true, () => true)).toBeNull();
    });
});

test('services from the link are kept when the master is chosen after them (services come first)', () => {
    const services: Service[] = [{ id: 'svc-1', name_ru: 'Стрижка', branch_id: 'branch-1', duration_min: 60 }];
    const params = new URLSearchParams('branch=branch-1&day=2030-01-05&service=svc-1') as ReadonlyURLSearchParams;
    const { result } = renderHook(() => {
        const selection = useBookingSelectionState({ bizId: 'biz-1', bizTz: tz, branches: data.branches, services, staff: data.staff, searchParams: params });
        const derived = useBookingFlowDerived({ ...selection, services, staff: data.staff, dateLocale: ru });
        return { ...selection, ...derived };
    });
    expect(result.current.staffId).toBe('');
    expect(result.current.serviceIds).toEqual(['svc-1']);
    act(() => result.current.setStaffId('staff-1'));
    expect(result.current.serviceIds).toEqual(['svc-1']);
    expect(result.current.staffCurrent?.id).toBe('staff-1');
    expect(result.current.totalDuration).toBe(60);
});
