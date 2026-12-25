/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { BookingsList } from '@/app/dashboard/bookings/components/BookingsList';
import { CalendarDaySection } from '@/app/dashboard/bookings/components/BookingsViewSections';
import StaffBookingsView from '@/app/staff/bookings/StaffBookingsView';
import { fetchDashboardBookingsDay } from '@/lib/dashboardBookingsPage';

/* What the lists of the team say of a visit: a visit of the live queue is marked and not moved by hand (docs/WALK_IN_QUEUE.md §11); the price and the client's wish. */

jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({
    useLanguage: () => ({ locale: 'ru', t: (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key }),
}));
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logWarn: jest.fn(), logError: jest.fn() }));
jest.mock('@/app/dashboard/clients/usePinnedNotes', () => ({ usePinnedNotes: () => new Map() }));
jest.mock('@/app/staff/bookings/CreateBookingForm', () => ({ CreateBookingForm: () => null }));
jest.mock('@/lib/dashboardBookingsPage', () => ({ ...jest.requireActual('@/lib/dashboardBookingsPage'), fetchDashboardBookingsDay: jest.fn() }));

const LABEL = ru['queue.workspace.title'];
const soon = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const visit = (id: string, extra: object = {}) => ({ id, status: 'confirmed' as const, start_at: soon(3), end_at: soon(4), client_name: `Клиент ${id}`, ...extra });

const listProps = { branches: [], onConfirm: jest.fn(), onCancel: jest.fn(), onMarkAttendance: jest.fn(), onMoved: jest.fn(), onCorrected: jest.fn(), currentPage: 1, totalCount: 1, onPageChange: jest.fn(), isLoading: false };

test('the list of the business: the price of the visit and the wish of the client, in the table and in the cards; nothing where there is none', () => {
    const { rerender } = render(<BookingsList {...listProps} bookings={[visit('a', { price_from: 700, price_to: 1200, client_note: 'Длинные волосы' })]} />);
    expect(screen.getAllByTestId('booking-price').map((item) => item.textContent)).toEqual(['700–1200 сом', '700–1200 сом']);
    for (const note of screen.getAllByTestId('booking-client-note')) expect(note.textContent).toBe('Пожелание клиента: Длинные волосы');
    expect(screen.getAllByTestId('booking-client-note')).toHaveLength(2);
    rerender(<BookingsList {...listProps} bookings={[visit('a', { price_from: null, price_to: null, client_note: null }), visit('b')]} />);
    expect(screen.queryByTestId('booking-price')).toBeNull();
    expect(screen.queryByTestId('booking-client-note')).toBeNull();
});

test('the list of the business: the label on the queue visit, «Перенести» only on a booking by time', () => {
    const booked = render(<BookingsList {...listProps} bookings={[visit('a')]} />);
    expect(screen.queryByTestId('booking-walk-in')).toBeNull();
    // The table and the cards of a phone.
    expect(screen.getAllByRole('button', { name: /^Перенести/ })).toHaveLength(2);
    booked.unmount();
    render(<BookingsList {...listProps} bookings={[visit('b', { walk_in: true })]} />);
    expect(screen.getAllByTestId('booking-walk-in').map((label) => label.textContent)).toEqual([LABEL, LABEL]);
    expect(screen.queryByRole('button', { name: /^Перенести/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Отменить/ })).toHaveLength(2);
});

test('the day of the masters: the queue visit reads as one', async () => {
    const row = (id: string, walk_in: boolean) => ({
        ...visit(id), start_at: '2026-10-19T04:00:00Z', end_at: '2026-10-19T04:30:00Z', branch_id: 'branch-1', staff_id: walk_in ? 'staff-1' : 'staff-2', client_id: null, client_phone: null,
        service: null, staff_name: 'Нурай', booking_services: [{ duration_min: 30, service: { name_ru: 'Стрижка', name_ky: null, name_en: null } }], correctable_until: null, walk_in, client_note: null, price_from: null, price_to: null,
    });
    jest.mocked(fetchDashboardBookingsDay).mockResolvedValue([row('a', false), row('b', true)]);
    window.history.replaceState({ kezekBookingCalendar: { bizId: 'biz-1', date: '2026-10-19', branchId: 'all' } }, '');
    render(<CalendarDaySection bizId="biz-1" timezone="Asia/Bishkek" branches={[{ id: 'branch-1', name: 'Центр' }]}
        staff={[{ id: 'staff-1', full_name: 'Нурай', branch_id: 'branch-1' }, { id: 'staff-2', full_name: 'Бакыт', branch_id: 'branch-1' }]} />);
    const labels = (await screen.findAllByTestId('calendar-booking')).map((link) => link.getAttribute('aria-label'));
    expect(labels).toEqual([`10:00–10:30, Клиент b, ${LABEL} · Стрижка, Подтверждено`, '10:00–10:30, Клиент a, Стрижка, Подтверждено']);
});

test('the bookings of the master: the label on the queue visit only', () => {
    const row = (id: string, source: string | null, client_note: string | null = null) => ({ ...visit(id), client_note, client_phone: null, services: null, branches: null, businesses: null, source });
    render(<StaffBookingsView bizId="biz" staffId="staff" branchId="branch" upcoming={[row('a', 'web', 'Длинные волосы'), row('b', 'walk_in')]} past={[]} services={[]} staff={[]} branches={[]} />);
    const labels = screen.getAllByTestId('booking-walk-in');
    expect(labels).toHaveLength(1);
    const item = labels[0].closest('li, article, tr') ?? labels[0].parentElement!.parentElement!;
    expect(within(item as HTMLElement).queryByText(/Клиент a/)).toBeNull();
    expect(labels[0].textContent).toBe(LABEL);
    // The master reads the wish before the visit.
    expect(screen.getAllByTestId('staff-booking-note').map((note) => note.textContent)).toEqual(['Пожелание клиентаДлинные волосы']);
});
