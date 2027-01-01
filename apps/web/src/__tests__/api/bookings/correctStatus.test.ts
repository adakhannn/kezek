/** POST /api/bookings/[id]/correct-status: the owner corrects «Выполнено» or «Не пришёл» within a day (docs/FINANCE_RULES.md). */
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    RateLimitConfigs: { normal: {} },
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { strictDb, type Row } from '../strictDb';

import { POST } from '@/app/api/bookings/[id]/correct-status/route';
import { getLocaleFromCookieServer } from '@/lib/cookies';
import { logError } from '@/lib/log';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

const BOOKING = '11111111-1111-4111-8111-111111111111';
const SHIFT = '22222222-2222-4222-8222-222222222222';
const UNTIL = '2034-01-03T06:00:00+00:00';
const rpc = jest.fn();
let rows: Row[];
const db = strictDb(() => ({ bookings: rows }));
const changes = {
    ok: true, status: 'no_show', applied: false, already: false, until: UNTIL, money: 'moved',
    benefit: { kind: 'package', name_ru: 'Пять стрижек', name_ky: 'Беш чач кыркуу', name_en: null },
    line: { amount: 1200, discount: 0, tips: 100, consumables: 50, payment_method: 'cash', restored: false }, sum: null,
    shift: { id: SHIFT, day: '2034-01-02', status: 'closed', revision: 7, before: { total: 3000, master: 1500, salon: 1500 }, after: { total: 1800, master: 900, salon: 900 } },
};
const post = (payload: unknown) => POST(
    new Request(`http://localhost/api/bookings/${BOOKING}/correct-status`, { method: 'POST', body: typeof payload === 'string' ? payload : JSON.stringify(payload) }),
    { params: Promise.resolve({ id: BOOKING }) },
);

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getLocaleFromCookieServer).mockResolvedValue(null);
    rows = [{ id: 'another', biz_id: 'biz-2' }, { id: BOOKING, biz_id: 'biz-1' }];
    rpc.mockResolvedValue({ data: changes, error: null });
    jest.mocked(getServiceClient).mockReturnValue({ rpc: (...args: unknown[]) => Object.assign(Promise.resolve(rpc(...args)), { abortSignal() { return this; } }), from: db } as never);
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: 'owner-1' } } as never);
});

test('without «apply» it is a question: nothing is corrected, and the answer says what would change', async () => {
    const response = await post({ attended: false });
    expect(response.status).toBe(200);
    const { ok, ...rest } = changes;
    expect(await response.json()).toEqual({ ok, data: { ...rest, booking_id: BOOKING, line: { ...rest.line, certificate: 0, certificate_short: 0 } } });
    expect(rpc.mock.calls).toEqual([['correct_booking_status_command', {
        p_booking_id: BOOKING, p_biz_id: 'biz-1', p_actor_id: 'owner-1', p_attended: false, p_reason: 'Исправлен статус записи', p_apply: false,
        p_amount: null, p_payment_method: null, p_expected_revision: null,
    }]]);
});

test('the correction carries the price, how it was paid, the shift the owner saw and a reason in the owner\'s language', async () => {
    jest.mocked(getLocaleFromCookieServer).mockResolvedValue('en');
    rpc.mockResolvedValue({ data: { ...changes, status: 'paid', applied: true, benefit: null, line: { ...changes.line, restored: true }, sum: { base: 1500 } }, error: null });
    const response = await post({ attended: true, apply: true, amount: 1500, payment_method: 'card', revision: 7 });
    expect((await response.json()).data).toMatchObject({ status: 'paid', applied: true, benefit: null, line: { tips: 100, restored: true }, sum: { base: 1500 } });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_attended: true, p_reason: 'The status of the booking was corrected', p_apply: true, p_amount: 1500, p_payment_method: 'card', p_expected_revision: 7 });
});

test('a booking that already has the status: the short answer of the database is filled up', async () => {
    rpc.mockResolvedValue({ data: { ok: true, status: 'no_show', applied: false, already: true, until: UNTIL }, error: null });
    expect((await (await post({ attended: false, apply: true })).json()).data).toEqual({
        booking_id: BOOKING, status: 'no_show', applied: false, already: true, until: UNTIL, money: 'none', benefit: null, line: null, sum: null, shift: null,
    });
});

test.each([
    ['no status', { apply: true }, 'validation'],
    ['someone else\'s business', { attended: true, biz_id: 'biz-2' }, 'validation'],
    ['not JSON', '{', 'validation'],
    ['a price below zero', { attended: true, amount: -1 }, 'amount_invalid'],
    ['a price as text', { attended: true, amount: '1200' }, 'amount_invalid'],
    ['an unknown way of payment', { attended: true, amount: 1200, payment_method: 'bonus' }, 'amount_invalid'],
])('%s is refused before the database', async (_name, payload, error) => {
    const response = await post(payload);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error });
    expect(rpc).not.toHaveBeenCalled();
});

test.each([
    [{ message: 'BOOKING_FORBIDDEN', code: '42501' }, 403, 'forbidden', 'только владелец'],
    [{ message: 'BOOKING_NOT_FOUND', code: 'P0002' }, 404, 'not_found', ''],
    [{ message: 'BOOKING_CHANGED', code: 'PT409' }, 409, 'booking_changed', ''],
    [{ message: 'CORRECTION_NOT_FINISHED', code: 'PT409' }, 409, 'not_finished', 'не завершена'],
    [{ message: 'CORRECTION_TOO_LATE', code: 'PT409' }, 409, 'correction_too_late', 'в течение суток'],
    [{ message: 'CORRECTION_HAS_REVIEW', code: 'PT409' }, 409, 'correction_has_review', 'отзыв'],
    [{ message: 'CORRECTION_TIME_TAKEN', code: 'PT409' }, 409, 'booking_slot_unavailable', 'другая запись'],
    [{ message: 'CORRECTION_AMOUNT_REQUIRED', code: '22023' }, 400, 'amount_required', 'стоимость визита'],
    [{ message: 'CORRECTION_AMOUNT_INVALID', code: '22023' }, 400, 'amount_invalid', 'Проверьте стоимость'],
    [{ message: 'SHIFT_STALE', code: 'PT409' }, 409, 'shift_changed', 'Смена изменилась'],
    [{ message: 'PACKAGE_CANCELLED', code: 'PT409' }, 409, 'package_cancelled', 'Продажа пакета'],
    [{ message: 'CERTIFICATE_CANCELLED', code: 'PT409' }, 409, 'certificate_cancelled', 'Остаток сертификата'],
    [{ message: 'SECTION_OFF: finance', code: 'PT409' }, 409, 'section_off', 'Включите раздел'],
    [{ message: 'canceling statement due to lock timeout', code: '55P03' }, 503, 'service_unavailable', 'Повторите'],
    [{ message: 'deadlock detected', code: '40P01' }, 503, 'service_unavailable', 'Повторите'],
    [{ message: 'could not serialize access', code: '40001' }, 409, 'booking_changed', ''],
    [{ message: 'relation "secret" is broken', code: 'XX000' }, 500, 'internal', ''],
])('%j → %i %s', async (failure, status, error, words) => {
    rpc.mockResolvedValue({ data: null, error: failure });
    const response = await post({ attended: false, apply: true });
    expect(response.status).toBe(status);
    const answer = await response.json();
    expect(answer).toMatchObject({ ok: false, error });
    expect(answer.message).toContain(words);
    expect(answer.message).not.toMatch(/relation|lock timeout|deadlock|serialize|[A-Z]{4,}_/);
    // Only what nobody foresaw is written down by the command, and never the text of the database.
    expect(jest.mocked(logError).mock.calls.filter(([scope]) => scope === 'BookingCorrection')).toHaveLength(status === 500 ? 1 : 0);
    expect(JSON.stringify(jest.mocked(logError).mock.calls)).not.toContain('secret');
});

test('an answer that is not one of the command is an error, never a success', async () => {
    rpc.mockResolvedValue({ data: { ok: false }, error: null });
    expect((await post({ attended: false, apply: true })).status).toBe(500);
});

test('an unknown booking and a signed-out reader', async () => {
    rows = [];
    expect((await post({ attended: false })).status).toBe(404);
    jest.mocked(resolveRequestAuthContext).mockResolvedValue(new Response(null, { status: 401 }) as never);
    expect((await post({ attended: false })).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
});
