import { canWaitForDecision, readBookingDayClosed } from '@/lib/scheduling/bookingDayClosed';
import type { DbClient } from '@/lib/supabaseTypes';

function client(answer: { data: unknown; error: { code?: string; message?: string } | null }) {
    const rpc = jest.fn().mockResolvedValue(answer);
    return { admin: { rpc } as unknown as DbClient, rpc };
}

test('reads booking_day_closed for the booking', async () => {
    const { admin, rpc } = client({ data: true, error: null });
    await expect(readBookingDayClosed(admin, 'b-1')).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledWith('booking_day_closed', { p_booking_id: 'b-1' });
});

test('a database without the function has no closed days', async () => {
    await expect(readBookingDayClosed(client({ data: null, error: { code: 'PGRST202' } }).admin, 'b-1')).resolves.toBe(false);
});

test('other errors are thrown, a non-boolean answer is false', async () => {
    const failure = { code: '57014', message: 'timeout' };
    await expect(readBookingDayClosed(client({ data: null, error: failure }).admin, 'b-1')).rejects.toBe(failure);
    await expect(readBookingDayClosed(client({ data: 'yes', error: null }).admin, 'b-1')).resolves.toBe(false);
});

test('only a confirmed visit ahead waits for the decision', () => {
    const now = new Date('2026-12-18T06:00:00Z');
    expect(canWaitForDecision('confirmed', '2026-12-18T07:00:00Z', now)).toBe(true);
    expect(canWaitForDecision('confirmed', '2026-12-18T05:00:00Z', now)).toBe(false);
    expect(canWaitForDecision('hold', '2026-12-18T07:00:00Z', now)).toBe(false);
    expect(canWaitForDecision('cancelled', '2026-12-18T07:00:00Z', now)).toBe(false);
});
