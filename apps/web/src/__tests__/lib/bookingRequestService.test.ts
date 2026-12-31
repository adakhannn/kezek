import { readFileSync } from 'node:fs';
import path from 'node:path';

import { bookingRpcResult, bookingRpcFailure } from './bookingRpcMock';
import { NextResponse } from 'next/server';

import { readBookingRequestIdentity } from '@/lib/bookingRequestHttp';
import { serverBookingEn } from '@/app/_components/i18n/dictionaries/serverBooking.en';
import { serverBookingKy } from '@/app/_components/i18n/dictionaries/serverBooking.ky';
import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { createConfirmedBooking, createInternalBookingRequest, isFinalBookingFailure } from '@/lib/bookingRequestService';
import { logWarn } from '@/lib/log';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const requestId = '11111111-1111-4111-8111-111111111111';
const guestSecret = 'a'.repeat(64);

test('missing, malformed or missing guest proof fail before a command can be issued', () => {
    for (const headers of [{}, { 'Idempotency-Key': 'new-key' }, { 'Idempotency-Key': requestId }]) {
        const response = readBookingRequestIdentity(new Request('http://localhost', { headers }), true);
        expect(response).toBeInstanceOf(NextResponse);
        expect((response as NextResponse).status).toBe(400);
    }
});

test('authenticated command cannot adopt a guest identity from a caller header', () => {
    expect(readBookingRequestIdentity(new Request('http://localhost', { headers: {
        'Idempotency-Key': requestId, 'X-Booking-Client-Token': guestSecret,
    } }), false)).toEqual({ requestId });
});

test('one atomic RPC receives caller identity and returns the committed receipt', async () => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data: { booking_id: 'receipt-id', confirmed: true }, error: null }));
    const input = { biz_id: 'test-biz' };
    expect(await createConfirmedBooking({ rpc }, { requestId, guestSecret }, input, null)).toEqual({ bookingId: 'receipt-id', confirmed: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('create_confirmed_booking', {
        p_request_id: requestId, p_payload: input, p_guest_secret: guestSecret, p_actor_id: null,
    });
});

test('the master who got the client comes from the database', async () => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data: { booking_id: 'receipt-id', staff_id: 'master', confirmed: true }, error: null }));
    expect(await createConfirmedBooking({ rpc }, { requestId, guestSecret }, { any_staff: true }, null)).toEqual({ bookingId: 'receipt-id', confirmed: true, staffId: 'master' });
});

test.each([
    ['BOOKING_REQUEST_CONFLICT', undefined, 409, 'booking_request_conflict'],
    ['time slot is already booked', undefined, 409, 'booking_slot_unavailable'],
    ['exclusion violation', '23P01', 409, 'booking_slot_unavailable'],
    ['SCHEDULE_SLOT_TAKEN', 'P0001', 409, 'booking_slot_unavailable'],
    ['BOOKING_AUTH_REQUIRED', undefined, 401, 'auth'],
    ['BOOKING_FORBIDDEN', undefined, 403, 'forbidden'],
    ['BUSINESS_NOT_BOOKABLE', '22023', 403, 'business_not_bookable'],
    ['client no longer exists', '23503', 400, 'validation'],
    // The master cannot take the client at this time any more: the page offers the free times again.
    ['SCHEDULE_OUTSIDE_WORKING_HOURS', undefined, 409, 'booking_slot_unavailable'],
    ['booking is outside effective schedule', 'P0001', 409, 'booking_slot_unavailable'],
    ['staff not found or inactive', 'P0001', 409, 'booking_slot_unavailable'],
    ['STAFF_DOES_NOT_PERFORM_SERVICE', '22023', 409, 'booking_slot_unavailable'],
    ['STAFF_NOT_BOOKABLE_ONLINE', '22023', 409, 'booking_slot_unavailable'],
    ['service not found or inactive', 'P0001', 400, 'validation'],
    ['invalid uuid contains private value', '22P02', 400, 'validation'],
    ['outbox unavailable with private payload', 'XX000', 503, 'service_unavailable'],
])('maps %s without exposing raw SQL/error details', async (message, code, status, error) => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data: null, error: { message, code, details: guestSecret } }));
    const response = await createConfirmedBooking({ rpc }, { requestId }, {}, 'verified-user');
    expect(response).toBeInstanceOf(NextResponse);
    expect((response as NextResponse).status).toBe(status);
    const body = await (response as NextResponse).json();
    expect(body.error).toBe(error);
    expect(JSON.stringify(body)).not.toContain(guestSecret);
    expect(JSON.stringify(body)).not.toContain('private');
});

test('internal RPC binds verified actor separately from the requested client and never passes guest proof', async () => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data: { booking_id: 'internal-id', confirmed: true }, error: null }));
    const input = { client_id: 'booking-client' };
    expect(await createInternalBookingRequest({ rpc }, { requestId }, input, 'verified-staff')).toEqual({ bookingId: 'internal-id', confirmed: true });
    expect(rpc).toHaveBeenCalledWith('create_internal_booking_request', { p_request_id: requestId, p_payload: input, p_actor_id: 'verified-staff' });
});

// The texts are the client's: what happened to the booking, never «the request failed» in English.
test.each([
    ['time slot is already booked', 'P0001', 'server.booking.rescheduleSlotTaken'],
    ['STAFF_NOT_BOOKABLE_ONLINE', '22023', 'server.booking.rescheduleTimeUnavailable'],
    ['service not found or inactive', 'P0001', 'server.booking.detailsChanged'],
    ['BUSINESS_NOT_BOOKABLE', '22023', 'server.booking.rescheduleBusinessNotBookable'],
    ['permission denied', '42501', 'server.booking.notCreated'],
    ['fetch failed', undefined, 'server.booking.resultUnknown'],
    // The first press may still be on its way and hold the receipt of this very request.
    ['canceling statement due to lock timeout', '55P03', 'server.booking.resultUnknown'],
    ['Could not connect with the database', 'PGRST001', 'server.booking.resultUnknown'],
    ['connection failure', '08006', 'server.booking.resultUnknown'],
    ['BOOKING_REQUEST_CONFLICT', undefined, 'server.booking.requestConflict'],
] as const)('says in the client\'s words what «%s» means', async (message, code, key) => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data: null, error: { message, code } }));
    const response = await createConfirmedBooking({ rpc }, { requestId }, {}, 'verified-user') as NextResponse;
    expect((await response.json()).message).toBe(serverBookingRu[key]);
    // Only an answer of the database makes it certain that nothing was booked.
    expect(isFinalBookingFailure(response)).toBe(key === 'server.booking.notCreated');
});

test('an ended session asks to sign in again, not «Not signed in»', async () => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data: null, error: { message: 'BOOKING_AUTH_REQUIRED', code: '42501' } }));
    const response = await createInternalBookingRequest({ rpc }, { requestId }, {}, 'verified-staff') as NextResponse;
    expect((await response.json()).message).toBe('Войдите в Kelchi заново');
});

// 20261223090000: the booking trigger refuses a master's absence day with SCHEDULE_OUTSIDE_WORKING_HOURS.
test('internal booking on an absence day is a validation error, not an outage', async () => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data: null, error: { message: 'SCHEDULE_OUTSIDE_WORKING_HOURS', code: 'P0001' } }));
    const response = await createInternalBookingRequest({ rpc }, { requestId }, { staff_id: 'absent-master' }, 'verified-staff');
    expect(response).toBeInstanceOf(NextResponse);
    expect((response as NextResponse).status).toBe(400);
    expect((await (response as NextResponse).json()).error).toBe('validation');
});

test.each([null, 'booking-id', { booking_id: 'id', confirmed: false }, { confirmed: true }])('rejects an incomplete command receipt (%j)', async data => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data, error: null }));
    const response = await createConfirmedBooking({ rpc }, { requestId }, {}, 'verified-user');
    expect((response as NextResponse).status).toBe(503);
});

test('transport loss after a possible commit is an uncertain retryable result, with no leaked proof', async () => {
    const rpc = jest.fn().mockReturnValue(bookingRpcFailure(new Error(`Transport lost: ${guestSecret}`)));
    const response = await createConfirmedBooking({ rpc }, { requestId, guestSecret }, {}, null);
    expect((response as NextResponse).status).toBe(503);
    const body = await (response as NextResponse).json();
    expect(body.error).toBe('service_unavailable');
    expect(JSON.stringify(body)).not.toContain(guestSecret);
    expect(rpc).toHaveBeenCalledTimes(1);
});

test('hung RPC is aborted at the deadline, returns uncertain 503 and is never retried internally', async () => {
    jest.useFakeTimers();
    let signal: AbortSignal | undefined;
    const rpc = jest.fn(() => ({ abortSignal: (value: AbortSignal) => {
        signal = value;
        return new Promise<never>(() => {});
    } }));
    try {
        const pending = createConfirmedBooking({ rpc }, { requestId, guestSecret }, {}, null);
        await jest.advanceTimersByTimeAsync(9999);
        expect(signal?.aborted).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        const response = await pending as NextResponse;
        expect(signal?.aborted).toBe(true);
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ error: 'service_unavailable' });
        expect(rpc).toHaveBeenCalledTimes(1);
        expect(rpc.mock.calls[0]).toEqual(['create_confirmed_booking', expect.objectContaining({
            p_request_id: requestId, p_guest_secret: guestSecret, p_actor_id: null,
        })]);
    } finally { jest.useRealTimers(); }
});

// 20261201090000: the guest limits and the horizon answer a stable code and a friendly message, never SQL text. So do the limits of an
// account (20261231920000), with 409: an app build of before them shows the words of a 409, and only «too many requests» at a 429.
test.each([
    ['GUEST_PHONE_BUSINESS_LIMIT', 'P0001', 429, 'guest_phone_business_limit', 'server.booking.guestPhoneBusinessLimit'],
    ['GUEST_PHONE_DAILY_LIMIT', 'P0001', 429, 'guest_phone_daily_limit', 'server.booking.guestPhoneDailyLimit'],
    ['GUEST_BUSINESS_DAILY_LIMIT', 'P0001', 429, 'guest_business_daily_limit', 'server.booking.guestBusinessDailyLimit'],
    ['CLIENT_BUSINESS_LIMIT', 'P0001', 409, 'client_business_limit', 'server.booking.clientBusinessLimit'],
    ['CLIENT_DAILY_LIMIT', 'P0001', 409, 'client_daily_limit', 'server.booking.clientDailyLimit'],
    ['BOOKING_TOO_FAR_AHEAD', '22023', 400, 'booking_too_far_ahead', 'server.booking.tooFarAhead'],
    ['INVALID_GUEST_PHONE', '22023', 400, 'invalid_guest_phone', 'server.booking.guestPhoneInvalid'],
    ['CLIENT_PHONE_REQUIRED', '22023', 400, 'client_phone_required', 'server.booking.clientPhoneRequired'],
    ['INVALID_CLIENT_PHONE', '22023', 400, 'invalid_client_phone', 'server.booking.guestPhoneInvalid'],
] as const)('maps the booking limit %s', async (message, code, status, error, key) => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data: null, error: { message, code, details: guestSecret } }));
    const response = await createConfirmedBooking({ rpc }, { requestId, guestSecret }, { biz_id: 'test-biz' }, null);
    expect((response as NextResponse).status).toBe(status);
    const body = await (response as NextResponse).json();
    expect(body).toEqual({ ok: false, error, message: serverBookingRu[key] });
    expect(JSON.stringify(body)).not.toContain(message);
});

test('the words of the account limits name the numbers the database keeps', () => {
    const sql = readFileSync(path.join(__dirname, '../../../../../supabase/generated/function-definitions.sql'), 'utf8').replace(/\r/g, '');
    const rule = sql.slice(sql.indexOf('-- signature: public.assert_client_booking_limits(uuid,uuid)\n')).split('\n;\n')[0];
    const kept = [...rule.matchAll(/>= (\d+) then\s+v_refused := '([A-Z_]+)'/g)].map(([, number, code]) => [code, number]);
    expect(kept.map(([code]) => code)).toEqual(['CLIENT_BUSINESS_LIMIT', 'CLIENT_DAILY_LIMIT']);
    for (const [code, number] of kept) {
        const key = code === 'CLIENT_DAILY_LIMIT' ? 'server.booking.clientDailyLimit' : 'server.booking.clientBusinessLimit';
        for (const words of [serverBookingRu, serverBookingKy, serverBookingEn]) expect(words[key]).toMatch(new RegExp(`(^|\\D)${number}\\D`));
    }
});

test('a business reaching the daily guest limit is reported to monitoring once per refusal, phones are not', async () => {
    const rpc = jest.fn().mockReturnValue(bookingRpcResult({ data: null, error: { message: 'GUEST_BUSINESS_DAILY_LIMIT', code: 'P0001' } }));
    await createConfirmedBooking({ rpc }, { requestId, guestSecret }, { biz_id: 'test-biz', client_phone: '+996555000111' }, null);
    expect(logWarn).toHaveBeenCalledWith('BookingRequest', 'Guest booking daily limit reached for a business', { bizId: 'test-biz' });
    expect(JSON.stringify(jest.mocked(logWarn).mock.calls)).not.toContain('+996555000111');
    jest.mocked(logWarn).mockClear();
    rpc.mockReturnValue(bookingRpcResult({ data: null, error: { message: 'GUEST_PHONE_DAILY_LIMIT', code: 'P0001' } }));
    await createConfirmedBooking({ rpc }, { requestId, guestSecret }, { biz_id: 'test-biz' }, null);
    expect(logWarn).not.toHaveBeenCalled();
});
