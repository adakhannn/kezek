/** @jest-environment jsdom */
import { bookingMoveNeedsCall } from '@shared-client/bookingHistory';
import type { BookingHistoryDto, BookingMoveOptionsDto } from '@shared-client/types';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ru } from '@/app/_components/i18n/dictionaries';
import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { BookingHistoryBlock } from '@/app/booking/[id]/BookingHistoryBlock';
import { BookingTeamActions } from '@/app/booking/[id]/BookingTeamActions';
import { MoveBookingDialog } from '@/components/dashboard/MoveBookingDialog';
import { loadBookingMoveOptions, postBookingMove } from '@/lib/bookingMoveClient';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock('@/app/_components/i18n/LanguageProvider', () => ({ useLanguage: jest.fn() }));
jest.mock('@/lib/bookingMoveClient', () => ({ loadBookingMoveOptions: jest.fn(), postBookingMove: jest.fn() }));

const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
const at = (time: string) => `${day}T${time}:00Z`;
const booking = { id: 'b-1', startAt: at('06:00'), timeZone: 'UTC' };
const options = (over: Partial<BookingMoveOptionsDto> = {}): BookingMoveOptionsDto => ({
    day, tz: 'UTC', start_at: booking.startAt, end_at: at('07:00'), client_reachable: true, client_phone: '+996555000111',
    staff: [{ id: 's-1', name: 'Айгуль', current: true, starts: [at('08:00')] }, { id: 's-2', name: 'Бермет', current: false, starts: [at('06:00'), at('09:00')] }], ...over,
});
const confirm = () => screen.getByTestId('move-confirm') as HTMLButtonElement;

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useLanguage).mockReturnValue({ locale: 'ru', t: (key: string, fallback?: string) => (ru as Record<string, string>)[key] ?? fallback ?? key } as ReturnType<typeof useLanguage>);
    jest.mocked(loadBookingMoveOptions).mockResolvedValue({ options: options() });
    jest.mocked(postBookingMove).mockResolvedValue({ ok: true });
});

test('a time and a reason are both needed; another master is one tap', async () => {
    const onMoved = jest.fn();
    render(<MoveBookingDialog booking={booking} onClose={jest.fn()} onMoved={onMoved} />);
    expect(await screen.findByText('08:00')).toBeTruthy();
    expect(loadBookingMoveOptions).toHaveBeenCalledWith('b-1', day, undefined);
    fireEvent.click(screen.getByRole('radio', { name: 'Бермет' }));
    fireEvent.click(screen.getByText('09:00'));
    expect(confirm().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Салон не работает в это время'));
    expect(screen.queryByTestId('move-tell-client')).toBeNull();
    fireEvent.click(confirm());
    await waitFor(() => expect(onMoved).toHaveBeenCalled());
    expect(postBookingMove).toHaveBeenCalledWith('b-1', { start_at: at('09:00'), staff_id: 's-2', reason_code: 'business_closed' }, undefined);
});

test('a client no message reaches: the salon calls first and says so', async () => {
    jest.mocked(loadBookingMoveOptions).mockResolvedValue({ options: options({ client_reachable: false }) });
    render(<MoveBookingDialog booking={booking} onClose={jest.fn()} onMoved={jest.fn()} />);
    fireEvent.click(await screen.findByText('08:00'));
    fireEvent.click(screen.getByLabelText('Записали по ошибке'));
    expect(screen.getByText('+996555000111').getAttribute('href')).toBe('tel:+996555000111');
    expect(confirm().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Клиент знает о переносе и согласен'));
    fireEvent.click(confirm());
    await waitFor(() => expect(postBookingMove).toHaveBeenCalledWith('b-1', expect.objectContaining({ client_told: true }), undefined));
});

test('a taken time is said, dropped and read again; a server that wants a call gets the tick', async () => {
    jest.mocked(postBookingMove).mockResolvedValueOnce({ ok: false, error: 'booking_slot_unavailable', message: 'Это время уже заняли.' })
        .mockResolvedValueOnce({ ok: false, error: 'move_client_soon', message: null });
    render(<MoveBookingDialog booking={booking} onClose={jest.fn()} onMoved={jest.fn()} />);
    fireEvent.click(await screen.findByText('08:00'));
    fireEvent.click(screen.getByLabelText('Записали по ошибке'));
    fireEvent.click(confirm());
    expect(await screen.findByText('Это время уже заняли.')).toBeTruthy();
    await waitFor(() => expect(loadBookingMoveOptions).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByText('08:00'));
    fireEvent.click(confirm());
    expect(await screen.findByTestId('move-tell-client')).toBeTruthy();
});

test('no free time, and a failed load with its retry', async () => {
    jest.mocked(loadBookingMoveOptions).mockResolvedValueOnce({ message: 'Нет связи' })
        .mockResolvedValueOnce({ options: options({ staff: [{ id: 's-1', name: 'Айгуль', current: true, starts: [] }] }) });
    render(<MoveBookingDialog booking={booking} onClose={jest.fn()} onMoved={jest.fn()} />);
    expect(await screen.findByText('Нет связи')).toBeTruthy();
    fireEvent.click(screen.getByText('Повторить'));
    expect((await screen.findByTestId('move-empty')).textContent).toContain('Выберите другой день');
});

test('«Не смогу принять»: another master first, the ready-made reason picked, the request answered', async () => {
    const history: BookingHistoryDto = {
        created_at: at('01:00'), events: [],
        request: { id: 'r-1', at: at('01:00'), staff_name: 'Айгуль', mine: false, reason_code: 'master_unavailable', reason_text: null },
        actions: { can_cancel: true, can_request: false, can_withdraw: false, can_decide: true, can_move: true },
    };
    render(<BookingTeamActions bookingId="b-1" history={history} startAt={booking.startAt} timeZone="UTC" />);
    fireEvent.click(screen.getByText('Передать другому или перенести'));
    fireEvent.click(await screen.findByText('06:00'));
    fireEvent.click(confirm());
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(postBookingMove).toHaveBeenCalledWith('b-1', { start_at: at('06:00'), staff_id: 's-2', reason_code: 'master_unavailable', cancel_request_id: 'r-1' }, undefined);
});

test('the history says who booked and from where, and nothing about it for a booking made before', () => {
    const show = (created_by: unknown) => render(<BookingHistoryBlock timeZone="UTC" history={{ created_at: at('01:00'), events: [], created_by } as never} />).unmount;
    let close = show({ actor_role: 'master', actor_name: 'Айгуль', via: 'cabinet' });
    expect(screen.getByTestId('booking-history-author').textContent).toBe('Айгуль, мастер');
    close();
    close = show({ actor_role: 'client', actor_name: null, via: 'queue' });
    expect(screen.getByTestId('booking-history-author').textContent).toBe('клиент · живая очередь');
    close();
    for (const unknown of [null, undefined]) {
        close = show(unknown);
        expect(screen.queryByTestId('booking-history-author')).toBeNull();
        close();
    }
});

test('the history shows both the time and the master, the reason and who told the client', () => {
    const event = { id: 'e', at: at('01:00'), status_from: null, status_to: null, actor_role: 'manager', actor_name: 'Бек', source: 'app', reason_text: null } as const;
    render(<BookingHistoryBlock timeZone="UTC" history={{ created_at: at('01:00'), events: [
        { ...event, kind: 'moved', reason_code: 'mistake', old_start_at: at('06:00'), new_start_at: at('09:00'), old_staff_name: 'Айгуль', new_staff_name: 'Бермет', client_told: true },
        { ...event, id: 'f', kind: 'moved', actor_role: 'client', reason_code: null, old_start_at: at('05:00'), new_start_at: at('06:00'), old_staff_name: null, new_staff_name: null },
        { ...event, id: 'g', kind: 'cancelled', actor_role: 'client', reason_code: null, old_start_at: null, new_start_at: null, old_staff_name: null, new_staff_name: null, after_move: true },
    ] as never }} />);
    const [moved, own, cancelled] = screen.getAllByTestId('booking-history-event').map((item) => item.textContent);
    expect(moved).toContain('Айгуль → Бермет');
    expect(moved).toContain('09:00');
    expect(moved).toContain('Записали по ошибке · клиента предупредили сами');
    expect(own).not.toContain('причина');
    expect(cancelled).toContain('после переноса салоном');
});

test('the call rule is the one of the database', () => {
    const now = new Date('2034-01-02T06:00:00Z');
    const far = { start_at: '2034-01-03T06:00:00Z', client_reachable: true };
    const soon = { start_at: '2034-01-02T07:00:00Z', client_reachable: true };
    expect(bookingMoveNeedsCall(far, '2034-01-02T08:00:00Z', now)).toBe(false);
    expect(bookingMoveNeedsCall(far, '2034-01-02T07:59:00Z', now)).toBe(true);
    expect(bookingMoveNeedsCall(soon, '2034-01-03T07:00:00Z', now)).toBe(true);
    expect(bookingMoveNeedsCall(soon, soon.start_at, now)).toBe(false);
    expect(bookingMoveNeedsCall({ ...far, client_reachable: false }, null, now)).toBe(true);
});

test('the laptop of the reception without an answer: the move may have been done, the same press is safe; an account keeps its words', async () => {
    const api = { base: '/api/reception/bookings', request: jest.fn() as unknown as typeof fetch };
    jest.mocked(postBookingMove).mockRejectedValue(new DOMException('No answer in time', 'AbortError'));
    for (const [given, text] of [[api, ru['reception.unknown.move']], [undefined, ru['booking.move.error']]] as const) {
        const { unmount } = render(<MoveBookingDialog booking={booking} onClose={jest.fn()} onMoved={jest.fn()} api={given} />);
        fireEvent.click(await screen.findByText('08:00'));
        fireEvent.click(screen.getByLabelText('Салон не работает в это время'));
        fireEvent.click(confirm());
        expect((await screen.findByRole('alert')).textContent).toBe(text);
        unmount();
    }
});
