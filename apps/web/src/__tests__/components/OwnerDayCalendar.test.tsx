/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { bookingsRu } from '@/app/_components/i18n/dictionaries/bookings.ru';
import { clientsRu } from '@/app/_components/i18n/dictionaries/clients.ru';
import { CalendarDaySection } from '@/app/dashboard/bookings/components/BookingsViewSections';
import { dayScale, placeVisits } from '@/app/dashboard/bookings/components/dayTimeline';
import type { DashboardBookingRow } from '@/lib/dashboardBookingsPage';

/* «Записи» → «День» of the owner: every visit of the day with its client and service, whatever the hour. */

const mockTexts: Record<string, string> = { ...bookingsRu, ...clientsRu };
const mockT = (key: string, fallback?: string) => mockTexts[key] ?? fallback ?? key;
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: () => ({ locale: 'ru', t: mockT }) }));
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logWarn: jest.fn(), logError: jest.fn() }));
const mockPins = new Map<string, unknown[]>();
jest.mock('@/app/dashboard/clients/usePinnedNotes', () => ({ usePinnedNotes: () => mockPins }));
const mockElsewhere = jest.fn();
jest.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: (...args: unknown[]) => ({ abortSignal: () => mockElsewhere(...args) }) } }));
const mockDay = jest.fn();
jest.mock('@/lib/dashboardBookingsPage', () => ({ fetchDashboardBookingsDay: (...args: unknown[]) => mockDay(...args) }));

const TZ = 'Asia/Bishkek';
const staff = [
    { id: 'staff-1', full_name: 'Нурай', branch_id: 'branch-1' },
    { id: 'staff-2', full_name: 'Бакыт', branch_id: 'branch-1' },
];
const props = { bizId: 'biz-1', timezone: TZ, staff, branches: [{ id: 'branch-1', name: 'Центр' }] };

function visit(id: string, from: string, to: string, over: Partial<DashboardBookingRow> = {}): DashboardBookingRow {
    return {
        id, status: 'confirmed', start_at: `2026-10-19T${from}:00+06:00`, end_at: `2026-10-19T${to}:00+06:00`, branch_id: 'branch-1', staff_id: 'staff-1',
        client_id: null, client_name: 'Айгуль', client_phone: null, service: null, staff_name: 'Нурай',
        booking_services: [{ duration_min: 30, service: { name_ru: 'Стрижка', name_ky: null, name_en: null } }], ...over,
    };
}
const names = () => screen.getAllByTestId('calendar-booking').map((link) => link.getAttribute('aria-label'));

beforeEach(() => {
    mockDay.mockReset();
    mockElsewhere.mockReset().mockResolvedValue({ data: [], error: null });
    mockPins.clear();
    window.history.replaceState({ kezekBookingCalendar: { bizId: 'biz-1', date: '2026-10-19', branchId: 'all' } }, '');
});

test('each master has the visits of the day with the client, the service and the state', async () => {
    mockPins.set('b-2', [{}]);
    mockDay.mockResolvedValue([
        visit('b-2', '12:00', '12:30', { client_name: 'Deleted client', status: 'paid' }),
        visit('b-1', '10:00', '10:30'),
    ]);
    render(<CalendarDaySection {...props} />);

    const [nurai, bakyt] = await screen.findAllByTestId('calendar-master');
    expect(within(nurai).getAllByRole('link').map((link) => link.getAttribute('aria-label'))).toEqual([
        '10:00–10:30, Айгуль, Стрижка, Подтверждено', '12:00–12:30, Удалённый клиент, Стрижка, Выполнено',
    ]);
    expect(within(nurai).getAllByTestId('client-important-badge')).toHaveLength(1);
    expect(bakyt.textContent).toBe('БакытЗаписей нет');
    // The business day, whatever the time zone of the browser.
    const [bizId, day] = mockDay.mock.calls[0];
    expect([bizId, day.start.toISOString(), day.end.toISOString()]).toEqual(['biz-1', '2026-10-18T18:00:00.000Z', '2026-10-19T18:00:00.000Z']);
});

test('a time taken in the other business of a master is not an empty cell, and a failure to read it keeps the day', async () => {
    mockDay.mockImplementation(async () => [visit('b-1', '10:00', '10:30'), visit('b-2', '18:00', '18:30')]);
    mockElsewhere.mockResolvedValueOnce({ data: [{ staff_id: 'staff-1', start_at: '2026-10-19T12:00:00+06:00', end_at: '2026-10-19T13:00:00+06:00' }], error: null })
        .mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    render(<CalendarDaySection {...props} />);
    const taken = await screen.findByTestId('calendar-elsewhere');
    expect(taken.textContent).toContain('Занят в другом месте');
    const [nurai, bakyt] = screen.getAllByTestId('calendar-master');
    expect(within(nurai).getAllByRole('listitem').map((item) => item.dataset.testid ?? 'visit')).toEqual(['visit', 'calendar-elsewhere', 'visit']);
    expect(within(bakyt).queryByTestId('calendar-elsewhere')).toBeNull();
    expect(mockElsewhere).toHaveBeenCalledWith('staff_elsewhere_times', { p_biz_id: 'biz-1', p_from: '2026-10-18T18:00:00.000Z', p_to: '2026-10-19T18:00:00.000Z' });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(mockElsewhere).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(screen.getByTestId('calendar-elsewhere')).toBeTruthy();
});

test('a visit at 8 in the morning, one at 22:30 and one of a dismissed master are on the calendar too', async () => {
    mockDay.mockResolvedValue([visit('early', '08:00', '08:30'), visit('late', '22:30', '23:30'), visit('gone', '11:00', '11:30', { staff_id: 'left', staff_name: 'Эрмек' })]);
    render(<CalendarDaySection {...props} />);
    await screen.findAllByTestId('calendar-master');
    expect(names().map((name) => name!.slice(0, 11))).toEqual(['08:00–08:30', '22:30–23:30', '11:00–11:30']);
    expect(screen.getByRole('heading', { name: 'Эрмек' })).toBeTruthy();
    expect(screen.getByText('08:00', { selector: '[aria-hidden] span' })).toBeTruthy();
});

test('the arrows step a day, and the visits of the day before are not shown under the new date', async () => {
    mockDay.mockResolvedValueOnce([visit('b-1', '10:00', '10:30')]);
    render(<CalendarDaySection {...props} />);
    await screen.findByTestId('calendar-booking');

    let answer: (rows: DashboardBookingRow[]) => void = () => {};
    mockDay.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Следующий день' }));
    expect(screen.getByLabelText('Дата календаря')).toHaveProperty('value', '2026-10-20');
    expect(screen.queryByTestId('calendar-booking')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Загрузка...');
    await act(async () => answer([]));
    expect(screen.getAllByTestId('calendar-master')).toHaveLength(2);

    mockDay.mockResolvedValueOnce([visit('b-1', '10:00', '10:30')]);
    fireEvent.click(screen.getByRole('button', { name: 'Предыдущий день' }));
    expect(await screen.findByTestId('calendar-booking')).toBeTruthy();
});

test('coming back to the tab reads the day again, and a failure then keeps what is shown', async () => {
    mockDay.mockResolvedValueOnce([visit('b-1', '10:00', '10:30')]).mockResolvedValueOnce([visit('b-1', '10:00', '10:30'), visit('b-2', '15:00', '15:30')]).mockRejectedValueOnce(new Error('offline'));
    render(<CalendarDaySection {...props} />);
    await screen.findByTestId('calendar-booking');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(names()).toHaveLength(2));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(mockDay).toHaveBeenCalledTimes(3));
    await act(async () => {});
    expect(names()).toHaveLength(2);
});

test('a branch without masters says so, not that the salon has none', async () => {
    mockDay.mockResolvedValue([]);
    window.history.replaceState({ kezekBookingCalendar: { bizId: 'biz-1', date: '2026-10-19', branchId: 'branch-2' } }, '');
    const { unmount } = render(<CalendarDaySection {...props} branches={[...props.branches, { id: 'branch-2', name: 'Юг' }]} />);
    expect(await screen.findByText('В этом филиале нет мастеров')).toBeTruthy();
    expect(screen.getByText('Выберите другой филиал или добавьте сюда мастера.')).toBeTruthy();
    expect(screen.queryByText('Мастеров пока нет')).toBeNull();
    unmount();

    window.history.replaceState({ kezekBookingCalendar: { bizId: 'biz-1', date: '2026-10-19', branchId: 'all' } }, '');
    render(<CalendarDaySection {...props} staff={[]} />);
    expect(await screen.findByText('Мастеров пока нет')).toBeTruthy();
});

describe('the hour scale', () => {
    const at = (id: string, from: string, to: string) => visit(id, from, to);

    test('is 9–22 and grows for an earlier or a later visit', () => {
        expect(dayScale([], TZ)).toEqual({ from: 9, to: 22 });
        expect(dayScale([at('a', '09:00', '22:00')], TZ)).toEqual({ from: 9, to: 22 });
        expect(dayScale([at('a', '07:45', '08:15'), at('b', '21:30', '22:15')], TZ)).toEqual({ from: 7, to: 23 });
        // Past midnight: drawn to the end of the day.
        expect(dayScale([{ id: 'n', start_at: '2026-10-19T23:30:00+06:00', end_at: '2026-10-20T00:30:00+06:00' }], TZ).to).toBe(24);
    });

    test('visits at the same time stand side by side, the others take the whole width', () => {
        const placed = placeVisits([at('a', '10:00', '11:00'), at('no-show', '12:00', '13:00'), at('instead', '12:30', '13:30'), at('next', '13:00', '14:00'), at('z', '14:00', '15:00')], TZ);
        expect(placed.get('a')).toEqual({ start: 600, end: 660, lane: 0, lanes: 1 });
        expect(placed.get('no-show')).toMatchObject({ lane: 0, lanes: 2 });
        expect(placed.get('instead')).toMatchObject({ lane: 1, lanes: 2 });
        expect(placed.get('next')).toMatchObject({ lane: 0, lanes: 2 });
        expect(placed.get('z')).toMatchObject({ lane: 0, lanes: 1 });
    });
});
