/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { Data } from '@/app/b/[slug]/types';
import BookingForm from '@/app/b/[slug]/view';
import { supabase } from '@/lib/supabaseClient';

// The booking flow (client design §4.4, D1): Филиал → Услуга → Мастер → Время → Проверка; single-choice
// steps advance by themselves, the review step is the only confirmation, «×» asks before dropping a choice.

const mockLanguage = { locale: 'ru', t: (_key: string, fallback?: string) => fallback ?? _key };
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => mockLanguage }));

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
        ],
        isLoading: false, isError: false, isFetching: false, error: null, refetch: jest.fn(),
    }),
}));
jest.mock('@/app/b/[slug]/hooks/useTemporaryTransfers', () => ({
    useTemporaryTransfers: () => ({ temporaryTransfers: [], workingLocations: undefined, loading: false, error: null }),
}));
jest.mock('@/app/b/[slug]/hooks/useBookingViewerMeta', () => ({ useBookingViewerMeta: () => ({ isAuthed: true }) }));
const mockCreateBooking = jest.fn();
jest.mock('@/app/b/[slug]/hooks/useBookingCreation', () => ({
    useBookingCreation: () => ({ createBooking: mockCreateBooking, loading: false }),
}));
jest.mock('@/app/b/[slug]/queue/WalkInQueueBlock', () => ({ WalkInQueueBlock: () => null }));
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
    biz: { id: 'biz-1', slug: 'test-biz', name: 'Салон', address: 'Адрес', phones: [], review_avg: null, review_count: 0, tz: 'Asia/Bishkek' },
    branches: [
        { id: 'branch-1', name: 'Центр', review_avg: null, review_count: 0 },
        { id: 'branch-2', name: 'Юг', review_avg: null, review_count: 0 },
    ],
    services: [
        { id: 'svc-1', name_ru: 'Стрижка', duration_min: 60, price_from: 500, branch_id: 'branch-1' },
        { id: 'svc-2', name_ru: 'Никто не делает', duration_min: 30, branch_id: 'branch-1' },
        { id: 'svc-3', name_ru: 'Маникюр', duration_min: 45, branch_id: 'branch-2' },
    ],
    staff: [
        { id: 'staff-1', full_name: 'Айбек', branch_id: 'branch-1', review_avg: null, review_count: 0 },
        { id: 'staff-2', full_name: 'Нурлан', branch_id: 'branch-1', review_avg: null, review_count: 0 },
        { id: 'staff-3', full_name: 'Айгуль', branch_id: 'branch-2', review_avg: null, review_count: 0 },
    ],
};

beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    mockSearchParams = new URLSearchParams();
    // Every day has one free hour of the asked master at 11:00 Bishkek.
    rpc.mockImplementation(async (_name: string, args: { p_day: string; p_staff_id?: string | null }) => ({
        data: [{ staff_id: args.p_staff_id ?? 'staff-1', branch_id: 'branch-1', start_at: `${args.p_day}T05:00:00Z`, end_at: `${args.p_day}T06:00:00Z` }],
        error: null,
    }));
    from.mockImplementation(() => {
        const query: Record<string, jest.Mock> = {};
        for (const name of ['select', 'eq', 'in', 'not', 'gte', 'order']) query[name] = jest.fn(() => query);
        query.lte = jest.fn(async () => ({ data: [], error: null }));
        return query;
    });
});

const title = () => screen.getByTestId('booking-step-title').textContent;

test('a client goes through every step and books from the review, with no other dialog', async () => {
    render(<BookingForm data={data} />);
    expect(title()).toBe('Филиал');

    // A single choice advances by itself.
    fireEvent.click(screen.getByRole('button', { name: /Центр/ }));
    await waitFor(() => expect(title()).toBe('Услуга'));
    // Only services someone at the branch performs.
    expect(screen.getAllByTestId('service-option').map((node) => node.textContent)).toEqual(['Стрижка']);
    expect((screen.getByTestId('booking-next') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('service-card'));
    expect(screen.getByTestId('booking-summary').textContent).toContain('60 мин');
    fireEvent.click(screen.getByTestId('booking-next'));

    await waitFor(() => expect(title()).toBe('Мастер'));
    expect(screen.getByTestId('master-card-any')).toBeTruthy();
    fireEvent.click(screen.getAllByTestId('master-card')[0]);

    await waitFor(() => expect(title()).toBe('Время'));
    const slot = await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 });
    fireEvent.click(slot[0]);
    expect(screen.getByTestId('booking-summary').textContent).toMatch(/11:00–12:00/);
    fireEvent.click(screen.getByTestId('booking-next'));

    await waitFor(() => expect(title()).toBe('Проверка'));
    expect(screen.getByTestId('review-master').textContent).toContain('Айбек');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('booking-submit'));
    expect(mockCreateBooking).toHaveBeenCalledTimes(1);
    const [startAt, staffId] = mockCreateBooking.mock.calls[0];
    expect((startAt as Date).toISOString()).toMatch(/T05:00:00.000Z$/);
    expect(staffId).toBe('staff-1');
});

test('«Изменить» on the review goes back to that step with the other choices kept', async () => {
    render(<BookingForm data={data} />);
    fireEvent.click(screen.getByRole('button', { name: /Центр/ }));
    await waitFor(() => expect(title()).toBe('Услуга'));
    fireEvent.click(screen.getByTestId('service-card'));
    fireEvent.click(screen.getByTestId('booking-next'));
    await waitFor(() => expect(title()).toBe('Мастер'));
    fireEvent.click(screen.getAllByTestId('master-card')[1]);
    await waitFor(() => expect(title()).toBe('Время'));
    fireEvent.click((await screen.findAllByTestId('time-slot', undefined, { timeout: 5000 }))[0]);
    fireEvent.click(screen.getByTestId('booking-next'));
    await waitFor(() => expect(title()).toBe('Проверка'));

    fireEvent.click(screen.getByRole('button', { name: /Изменить.*мастер/i }));
    expect(title()).toBe('Мастер');
    expect(screen.getAllByTestId('master-card')[1].getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('booking-context').textContent).toContain('Центр');
});

test('one branch: the flow starts at «Услуга»', async () => {
    render(<BookingForm data={{ ...data, branches: [data.branches[0]] }} />);
    expect(title()).toBe('Услуга');
    expect((await screen.findAllByTestId('service-option')).length).toBeGreaterThan(0);
});

test('«×» leaves at once without a choice and asks with one', async () => {
    const view = render(<BookingForm data={data} />);
    fireEvent.click(screen.getByTestId('booking-close'));
    expect(mockRouter.push).toHaveBeenCalledWith('/b/test-biz');
    view.unmount();

    mockRouter.push.mockClear();
    render(<BookingForm data={data} />);
    fireEvent.click(screen.getByRole('button', { name: /Центр/ }));
    fireEvent.click(screen.getByTestId('booking-close'));
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(await screen.findByText('Выйти из записи?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Остаться' }));
    await waitFor(() => expect(screen.queryByText('Выйти из записи?')).toBeNull());
    expect(mockRouter.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('booking-close'));
    fireEvent.click(await screen.findByRole('button', { name: 'Выйти' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/b/test-biz');
});

test('«Назад» on a later step goes one step back', async () => {
    render(<BookingForm data={data} />);
    fireEvent.click(screen.getByRole('button', { name: /Центр/ }));
    await waitFor(() => expect(title()).toBe('Услуга'));
    act(() => { fireEvent.click(screen.getByTestId('booking-back')); });
    expect(title()).toBe('Филиал');
    expect(screen.getByRole('button', { name: /Центр/ }).getAttribute('aria-pressed')).toBe('true');
});
