/** B-005: the language of a guest booking travels from the page to the booking command, and the migration stores only that. */
import fs from 'node:fs';
import path from 'node:path';

import { createGuestBookingRequest } from '@/lib/quickBookGuestClient';
import { runQuickBookGuestHttp } from '@/lib/quickBookGuestHttpService';

const mockRpc = jest.fn();
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: () => ({ rpc: mockRpc }) }));
const mockRequest: { header: string | null; cookie: string | null } = { header: null, cookie: null };
jest.mock('next/headers', () => ({
    headers: async () => ({ get: () => mockRequest.header }),
    cookies: async () => ({ get: () => (mockRequest.cookie ? { value: mockRequest.cookie } : undefined) }),
}));

const body = {
    biz_id: '11111111-1111-4111-8111-111111111111', branch_id: '22222222-2222-4222-8222-222222222222',
    service_id: '33333333-3333-4333-8333-333333333333', staff_id: '44444444-4444-4444-8444-444444444444',
    start_at: '2035-01-01T10:00:00Z', client_name: 'Synthetic Guest', client_phone: '+996555000111',
};

test.each([
    ['the page header', { header: 'ky', cookie: 'ru' }, 'ky'],
    ['the cookie of a page loaded before the header', { header: null, cookie: 'en' }, 'en'],
    ['nothing: not known, never a guessed Russian', { header: null, cookie: null }, null],
    ['an unknown value', { header: 'de', cookie: null }, null],
])('the booking command gets the language from %s', async (_name, request, locale) => {
    Object.assign(mockRequest, request);
    mockRpc.mockReturnValue({ abortSignal: async () => ({ data: { booking_id: 'booking', confirmed: true }, error: null }) });
    const response = await runQuickBookGuestHttp(new Request('http://localhost/api/quick-book-guest', {
        method: 'POST', body: JSON.stringify(body),
        headers: { 'Idempotency-Key': '55555555-5555-4555-8555-555555555555', 'X-Booking-Client-Token': 'a'.repeat(64) },
    }));
    expect(response.status).toBe(200);
    expect(mockRpc).toHaveBeenLastCalledWith('create_confirmed_booking', expect.objectContaining({ p_payload: expect.objectContaining({ client_locale: locale }) }));
});

test('the page sends its language as a header: a retry after a language switch is still the same request', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, data: { booking_id: 'booking', confirmed: true } })));
    const requestHeaders = jest.fn().mockResolvedValue({ 'Idempotency-Key': 'key' });
    await createGuestBookingRequest(body, { fetchImpl, requestHeaders, acknowledgeRequest: jest.fn(), locale: 'ky' });
    expect(requestHeaders).toHaveBeenCalledWith(body, true);
    const init = fetchImpl.mock.calls[0][1];
    expect(init.headers).toMatchObject({ 'x-kezek-locale': 'ky' });
    expect(init.body).toBe(JSON.stringify(body));
});

test('20261231260000 changes one statement of the booking command and keeps the language out of the request hash', () => {
    const migrations = path.resolve(__dirname, '../../../../../supabase/migrations');
    const command = (file: string) => {
        const sql = fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r\n/g, '\n');
        const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.create_confirmed_booking');
        return sql.slice(start, sql.indexOf('$function$\n;', start)).split('\n');
    };
    const before = command('20261205090100_billing_over_limit_booking_refusal.sql');
    const after = command('20261231260000_guest_booking_language.sql');
    expect(before.filter((line) => !after.includes(line))).toEqual(["    update public.bookings set source = 'guest' where id = v_booking_id;"]);
    expect(after).toHaveLength(before.length + 3);
    const text = after.join('\n');
    expect(text.slice(text.indexOf('v_payload := jsonb_build_object('), text.indexOf('v_payload_hash :='))).not.toContain('client_locale');
});
