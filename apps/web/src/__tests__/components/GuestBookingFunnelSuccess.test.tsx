/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { useGuestBooking } from '@/app/b/[slug]/hooks/useGuestBooking';
import { getSessionId, trackFunnelEvent } from '@/lib/funnelEvents';
import { createGuestBookingRequest } from '@/lib/quickBookGuestClient';

jest.mock('@/lib/quickBookGuestClient', () => ({ createGuestBookingRequest: jest.fn() }));
jest.mock('@/lib/funnelEvents', () => ({ getSessionId: jest.fn(() => 'anonymous-session'), trackFunnelEvent: jest.fn().mockResolvedValue(undefined) }));
const showError = jest.fn();
const created = jest.fn();
const taken = jest.fn();
const sent = jest.fn();

beforeEach(() => { jest.clearAllMocks(); jest.useFakeTimers(); });
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

function setup(clientNote?: string) {
    return renderHook(() => useGuestBooking({
        bizId: 'biz', businessTz: 'Asia/Bishkek', branchId: 'branch', staffId: 'any', clientNote,
        services: [{ id: 'service', branch_id: 'branch', name_ru: 'Test', duration_min: 60, price_from: 100, price_to: 300 }],
        t: (key, fallback) => fallback ?? key, feedback: { showError }, onBookingSent: sent, onBookingCreated: created, onSlotUnavailable: taken,
    }));
}

it('sends the anonymous funnel session with the booking; the server records booking_success (no browser beacon)', async () => {
    jest.mocked(createGuestBookingRequest).mockResolvedValue({ bookingId: 'created-id', confirmed: true });
    const { result } = setup();
    act(() => { result.current.openModal(new Date('2026-10-12T03:00:00Z'), 'actual-staff'); result.current.setForm({ client_name: 'LIVE TEST Guest', client_phone: '+996500574029' }); });
    await act(async () => { await result.current.createGuestBooking(); });
    // Nobody was chosen: the master is the one shown for this time, and the database knows it.
    expect(createGuestBookingRequest).toHaveBeenCalledWith(expect.objectContaining({ staff_id: 'actual-staff', any_staff: true }), { captchaToken: null, funnelSessionId: 'anonymous-session', locale: 'ru' });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(trackFunnelEvent).not.toHaveBeenCalled();
    expect(getSessionId).toHaveBeenCalledTimes(1);
    expect(created).toHaveBeenCalledTimes(1);
});

it('the wish typed on «Проверка» goes with the booking of a guest; without one nothing is added', async () => {
    jest.mocked(createGuestBookingRequest).mockResolvedValue({ bookingId: 'created-id', confirmed: true });
    for (const note of ['Длинные волосы', undefined]) {
        const { result } = setup(note);
        act(() => { result.current.openModal(new Date('2035-01-01T03:00:00Z'), 'synthetic-staff'); result.current.setForm({ client_name: 'Synthetic Guest', client_phone: '+996555000111' }); });
        await act(async () => { await result.current.createGuestBooking(); });
    }
    const [withNote, without] = jest.mocked(createGuestBookingRequest).mock.calls.map(([body]) => body);
    expect(withNote).toMatchObject({ client_note: 'Длинные волосы' });
    expect(without).not.toHaveProperty('client_note');
});

it('does not report success for a locally invalid guest request', async () => {
    const { result } = setup();
    act(() => { result.current.openModal(new Date('2026-10-12T03:00:00Z'), 'actual-staff'); });
    await act(async () => { await result.current.createGuestBooking(); });
    expect(createGuestBookingRequest).not.toHaveBeenCalled();
    expect(trackFunnelEvent).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalled();
});

it('a time taken meanwhile: the form closes with a message, and the typed name and number wait for another time', async () => {
    jest.mocked(createGuestBookingRequest).mockRejectedValue(Object.assign(new Error('The selected time is no longer available'), { code: 'booking_slot_unavailable', status: 409 }));
    const { result } = setup();
    const typed = { client_name: 'Synthetic Guest', client_phone: '+996555000111' };
    act(() => { result.current.openModal(new Date('2035-01-01T03:00:00Z'), 'synthetic-staff'); result.current.setForm(typed); });
    await act(async () => { await result.current.createGuestBooking(); });
    expect(result.current).toMatchObject({ modalOpen: false, loading: false, form: typed });
    expect(showError.mock.calls).toEqual([['Это время уже занято. Выберите другое.']]);
    expect(taken).toHaveBeenCalledTimes(1);
    expect(created).not.toHaveBeenCalled();
    act(() => { result.current.openModal(new Date('2035-01-01T04:00:00Z'), 'synthetic-staff'); });
    expect(result.current).toMatchObject({ modalOpen: true, form: typed });
});

it('no answer: the form stays as it is, so the same press sends the same request again', async () => {
    jest.mocked(createGuestBookingRequest).mockRejectedValue(Object.assign(new Error('Failed to create booking'), { status: 504 }));
    const { result } = setup();
    const typed = { client_name: 'Synthetic Guest', client_phone: '+996555000111' };
    act(() => { result.current.openModal(new Date('2035-01-01T03:00:00Z'), 'synthetic-staff'); result.current.setForm(typed); });
    await act(async () => { await result.current.createGuestBooking(); });
    expect(result.current).toMatchObject({ modalOpen: true, loading: false, form: typed });
    expect(showError.mock.calls).toEqual([['booking.error.noAnswer']]);
    expect(taken).not.toHaveBeenCalled();
    await act(async () => { await result.current.createGuestBooking(); });
    const [first, second] = jest.mocked(createGuestBookingRequest).mock.calls;
    expect(second[0]).toEqual(first[0]);
});

it('submits only once when two clicks use the same render before loading updates', async () => {
    let finish!: (value: { bookingId: string }) => void;
    jest.mocked(createGuestBookingRequest).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { result } = setup();
    act(() => {
        result.current.openModal(new Date('2035-01-01T03:00:00Z'), 'synthetic-staff');
        result.current.setForm({ client_name: 'Synthetic Guest', client_phone: '+996555000111' });
    });
    let first!: Promise<void>;
    act(() => {
        first = result.current.createGuestBooking();
        void result.current.createGuestBooking();
    });
    expect(createGuestBookingRequest).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ bookingId: 'one-booking' }); await first; });
    expect(created).toHaveBeenCalledTimes(1);
    expect(trackFunnelEvent).not.toHaveBeenCalled();
});
