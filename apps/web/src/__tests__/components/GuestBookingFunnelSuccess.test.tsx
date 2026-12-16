/** @jest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { useGuestBooking } from '@/app/b/[slug]/hooks/useGuestBooking';
import { getSessionId, trackFunnelEvent } from '@/lib/funnelEvents';
import { createGuestBookingRequest } from '@/lib/quickBookGuestClient';

jest.mock('@/lib/quickBookGuestClient', () => ({ createGuestBookingRequest: jest.fn() }));
jest.mock('@/lib/funnelEvents', () => ({ getSessionId: jest.fn(() => 'anonymous-session'), trackFunnelEvent: jest.fn().mockResolvedValue(undefined) }));
const showError = jest.fn();
const created = jest.fn();

beforeEach(() => { jest.clearAllMocks(); jest.useFakeTimers(); });
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

function setup() {
    return renderHook(() => useGuestBooking({
        bizId: 'biz', businessTz: 'Asia/Bishkek', branchId: 'branch', staffId: 'any',
        services: [{ id: 'service', branch_id: 'branch', name_ru: 'Test', duration_min: 60, price_from: 100, price_to: 300 }],
        t: (key, fallback) => fallback ?? key, feedback: { showError }, onBookingCreated: created,
    }));
}

it('sends the anonymous funnel session with the booking; the server records booking_success (no browser beacon)', async () => {
    jest.mocked(createGuestBookingRequest).mockResolvedValue({ bookingId: 'created-id', confirmed: true });
    const { result } = setup();
    act(() => { result.current.openModal(new Date('2026-10-12T03:00:00Z'), 'actual-staff'); result.current.setForm({ client_name: 'LIVE TEST Guest', client_phone: '+996500574029', client_email: '' }); });
    await act(async () => { await result.current.createGuestBooking(); });
    expect(createGuestBookingRequest).toHaveBeenCalledWith(expect.anything(), { captchaToken: null, funnelSessionId: 'anonymous-session', locale: 'ru' });
    expect(trackFunnelEvent).not.toHaveBeenCalled();
    expect(getSessionId).toHaveBeenCalledTimes(1);
    expect(created).toHaveBeenCalledTimes(1);
});

it('does not report success for a locally invalid guest request', async () => {
    const { result } = setup();
    act(() => { result.current.openModal(new Date('2026-10-12T03:00:00Z'), 'actual-staff'); });
    await act(async () => { await result.current.createGuestBooking(); });
    expect(createGuestBookingRequest).not.toHaveBeenCalled();
    expect(trackFunnelEvent).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalled();
});

it('submits only once when two clicks use the same render before loading updates', async () => {
    let finish!: (value: { bookingId: string }) => void;
    jest.mocked(createGuestBookingRequest).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { result } = setup();
    act(() => {
        result.current.openModal(new Date('2035-01-01T03:00:00Z'), 'synthetic-staff');
        result.current.setForm({ client_name: 'Synthetic Guest', client_phone: '+996555000111', client_email: '' });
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
