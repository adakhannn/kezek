import { NextResponse } from 'next/server';
import { runQuickBookGuestHttp } from '@/lib/quickBookGuestHttpService';
import { validateRequest } from '@/lib/validation/apiValidation';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { runQuickBookGuest } from '@/lib/quickBookGuestService';

jest.mock('@/lib/validation/apiValidation', () => ({ validateRequest: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/quickBookGuestService', () => ({ runQuickBookGuest: jest.fn() }));

const payload = {
    biz_id: '11111111-1111-4111-8111-111111111111', branch_id: '22222222-2222-4222-8222-222222222222',
    service_id: '33333333-3333-4333-8333-333333333333', staff_id: '44444444-4444-4444-8444-444444444444',
    start_at: '2035-01-01T10:00:00Z', client_name: 'Synthetic Guest', client_phone: '+996555000111',
};
const requestId = '55555555-5555-4555-8555-555555555555';
const guestSecret = 'a'.repeat(64);
const supabase = { rpc: jest.fn() };
const request = (headers: Record<string, string> = { 'Idempotency-Key': requestId, 'X-Booking-Client-Token': guestSecret }) => new Request('http://localhost/api/quick-book-guest', { method: 'POST', headers });

beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(createSupabaseAdminClient).mockReturnValue(supabase as never);
    jest.mocked(validateRequest).mockResolvedValue({ success: true, data: payload });
    jest.mocked(runQuickBookGuest).mockResolvedValue({ bookingId: 'receipt-id', confirmed: true });
});

test.each([{}, { 'Idempotency-Key': requestId }])('missing request identity/proof fails before booking work (%j)', async headers => {
    expect((await runQuickBookGuestHttp(request(headers))).status).toBe(400);
    expect(runQuickBookGuest).not.toHaveBeenCalled();
    expect(createSupabaseAdminClient).not.toHaveBeenCalled();
});

test('preserves request validator failure', async () => {
    const invalid = NextResponse.json({ ok: false, error: 'validation' }, { status: 400 });
    jest.mocked(validateRequest).mockResolvedValue({ success: false, response: invalid });
    expect(await runQuickBookGuestHttp(request())).toBe(invalid);
    expect(runQuickBookGuest).not.toHaveBeenCalled();
    expect(createSupabaseAdminClient).not.toHaveBeenCalled();
});

test('forwards guest identity on a service-only client and wraps only the atomic receipt', async () => {
    const response = await runQuickBookGuestHttp(request());
    expect(runQuickBookGuest).toHaveBeenCalledWith({ admin: supabase, identity: { requestId, guestSecret } }, expect.objectContaining(payload));
    expect(await response.json()).toEqual({ ok: true, data: { booking_id: 'receipt-id', staff_id: payload.staff_id, confirmed: true } });
});

test('normalizes complex service fallback', async () => {
    const { service_id, ...base } = payload;
    jest.mocked(validateRequest).mockResolvedValue({ success: true, data: { ...base, services: [{ service_id, duration_min: 30 }] } });
    await runQuickBookGuestHttp(request());
    expect(runQuickBookGuest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ service_id, services: [{ service_id, duration_min: 30 }] }));
});

test('preserves unavailable atomic result rather than returning a partial booking id', async () => {
    const unavailable = NextResponse.json({ ok: false, error: 'service_unavailable' }, { status: 503 });
    jest.mocked(runQuickBookGuest).mockResolvedValue(unavailable);
    expect(await runQuickBookGuestHttp(request())).toBe(unavailable);
});

// 20261201090000: the guest phone is normalised to E.164 on the server; +996 needs exactly 9 digits.
test.each(['+99655500011', '+9965550001112'])('refuses an implausible Kyrgyz phone %s before the command', async (client_phone) => {
    jest.mocked(validateRequest).mockResolvedValue({ success: true, data: { ...payload, client_phone } });
    const response = await runQuickBookGuestHttp(request());
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('invalid_guest_phone');
    expect(runQuickBookGuest).not.toHaveBeenCalled();
});

test('forwards the phone in E.164 and accepts other countries', async () => {
    jest.mocked(validateRequest).mockResolvedValue({ success: true, data: { ...payload, client_phone: '+12025550143' } });
    expect((await runQuickBookGuestHttp(request())).status).toBe(200);
    expect(runQuickBookGuest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ client_phone: '+12025550143' }));
});

test('a guest booking from the website records booking_success under its funnel session, without contacts', async () => {
    const insert = jest.fn().mockResolvedValue({ error: null });
    jest.mocked(createSupabaseAdminClient).mockReturnValue({ ...supabase, from: jest.fn(() => ({ insert })) } as never);
    const response = await runQuickBookGuestHttp(request({ 'Idempotency-Key': requestId, 'X-Booking-Client-Token': guestSecret, 'X-Funnel-Session': 'session_guest_1' }));
    expect(response.status).toBe(200);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
        event_type: 'booking_success', source: 'public', booking_id: 'receipt-id', session_id: 'session_guest_1',
        branch_id: payload.branch_id, biz_id: payload.biz_id,
    }));
    expect(JSON.stringify(insert.mock.calls)).not.toMatch(/Synthetic Guest|555000111/);
});
