/** GET /api/bookings/[id]/calendar: «Добавить в календарь» (docs/BUGS.md B-040). */
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { GET } from '@/app/api/bookings/[id]/calendar/route';
import { logError } from '@/lib/log';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';

const ID = '11111111-1111-4111-8111-111111111111';
const row = {
    id: ID, status: 'confirmed', start_at: '2026-12-28T04:00:00Z', end_at: '2026-12-28T05:00:00Z', staff_name: 'Айбек',
    services: [{ name_ru: 'Стрижка', name_ky: null, name_en: null }], tz: 'Asia/Bishkek', salon: { name: 'Салон Ак', slug: 'salon-ak', phones: null, branch: null },
};
const rpc = jest.fn();
const get = (id = ID) => GET(new Request(`http://localhost/api/bookings/${id}/calendar`), { params: Promise.resolve({ id }) });

beforeEach(() => {
    jest.clearAllMocks();
    rpc.mockResolvedValue({ data: [row], error: null });
    jest.mocked(createSupabaseAnonClient).mockReturnValue({ rpc } as never);
});

test('answers with an event a phone opens in its calendar, read as an anonymous visitor', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/calendar');
    expect(response.headers.get('content-disposition')).toBe('inline; filename="kelchi.ics"');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.text()).toContain('SUMMARY:Стрижка — Салон Ак');
    expect(rpc).toHaveBeenCalledWith('booking_receipt_public', { p_id: ID });
});

test('a booking cancelled in the meantime opens its page instead', async () => {
    rpc.mockResolvedValue({ data: [{ ...row, status: 'cancelled' }], error: null });
    const response = await get();
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toMatch(new RegExp(`/booking/${ID}$`));
});

test('an unknown booking, a bad id and a database failure', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect((await get()).status).toBe(404);
    expect((await get('not-an-id')).status).toBe(400);
    rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'canceling statement' } });
    const failed = await get();
    expect(failed.status).toBe(500);
    expect(JSON.stringify(await failed.json())).not.toContain('canceling statement');
    expect(logError).toHaveBeenCalled();
});
