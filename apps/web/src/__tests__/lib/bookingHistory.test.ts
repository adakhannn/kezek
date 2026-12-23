import { runBookingHistoryHttp } from '@/lib/bookingHistoryHttpService';
import { publicCancellation, readBookingCancellation, readBookingHistory } from '@/lib/bookingHistoryService';
import { cancellationParts } from '@/lib/notifications/cancellationText';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

const BOOKING = '11111111-1111-4111-8111-111111111111';
const rpc = jest.fn();
const admin = { rpc };
const row = { actor_id: 'u-1', actor_role: 'manager', actor_name: 'Айгуль', via: 'cabinet', reason_code: 'other', reason_text: 'Отключили воду', biz_slug: 'salon' };

beforeEach(() => {
    rpc.mockReset();
    jest.mocked(getServiceClient).mockReturnValue(admin as never);
});

describe('the cancellation', () => {
    test('the client gets the side and the reason, never the person', async () => {
        rpc.mockResolvedValue({ data: row, error: null });
        const cancellation = await readBookingCancellation(admin, BOOKING);
        expect(rpc).toHaveBeenCalledWith('booking_cancellation', { p_booking_id: BOOKING });
        expect(cancellation).toMatchObject({ by: 'business', actorId: 'u-1', actorName: 'Айгуль', bizSlug: 'salon' });
        expect(publicCancellation(cancellation)).toEqual({ by: 'business', reason_code: 'other', reason_text: 'Отключили воду' });
    });

    test('one from before the history is null; an unknown reason code is dropped; a failed read is thrown', async () => {
        rpc.mockResolvedValueOnce({ data: null, error: null });
        expect(await readBookingCancellation(admin, BOOKING)).toBeNull();
        expect(publicCancellation(null)).toBeNull();
        rpc.mockResolvedValueOnce({ data: { ...row, reason_code: 'ill' }, error: null });
        expect((await readBookingCancellation(admin, BOOKING))!.reason_code).toBeNull();
        const error = { message: 'timeout' };
        rpc.mockResolvedValueOnce({ data: null, error });
        await expect(readBookingCancellation(admin, BOOKING)).rejects.toBe(error);
    });
});

describe('GET /api/bookings/[id]/history', () => {
    const get = () => runBookingHistoryHttp(new Request(`http://localhost/api/bookings/${BOOKING}/history`), { params: Promise.resolve({ id: BOOKING }) });
    beforeEach(() => { jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: 'u-1' } } as never); });

    test('asks as the signed-in person; the SQL decides who may read', async () => {
        const history = { created_at: '2026-12-16T05:00:00Z', events: [{ id: 'e-1', kind: 'cancelled' }] };
        rpc.mockResolvedValue({ data: history, error: null });
        const response = await get();
        expect(response.status).toBe(200);
        // A database of before the requests says nothing about them: no buttons.
        expect(await response.json()).toEqual({ ok: true, data: { ...history, created_by: null, request: null, actions: null, correction: null } });
        expect(rpc).toHaveBeenCalledWith('booking_history', { p_booking_id: BOOKING, p_actor_id: 'u-1' });
    });

    test('says who booked in a field of its own, never among the events', async () => {
        const created_by = { actor_role: 'branch_admin', actor_name: 'Айгуль', via: 'cabinet' };
        rpc.mockResolvedValue({ data: { created_at: '2026-12-16T05:00:00Z', events: [], created_by }, error: null });
        expect((await (await get()).json()).data).toMatchObject({ created_by, events: [] });
        rpc.mockResolvedValue({ data: { created_at: '2026-12-16T05:00:00Z', events: [], created_by: null }, error: null });
        expect((await (await get()).json()).data.created_by).toBeNull();
    });

    test('passes on the open request and what the reader may do, as true or false only', async () => {
        const request = { id: 'r-1', staff_name: 'Айгуль', mine: false, reason_code: 'mistake', reason_text: null };
        rpc.mockResolvedValue({ data: { created_at: '2026-12-16T05:00:00Z', events: [], request, actions: { can_cancel: true, can_decide: 'yes' } }, error: null });
        expect((await (await get()).json()).data).toMatchObject({ request, actions: { can_cancel: true, can_request: false, can_withdraw: false, can_decide: false } });
    });

    test('until when a finished visit may be corrected, and whether by the reader', async () => {
        const read = async (correction: unknown) => {
            rpc.mockResolvedValue({ data: { created_at: '2026-12-16T05:00:00Z', events: [], correction }, error: null });
            return (await (await get()).json()).data.correction;
        };
        const until = '2026-12-17T05:00:00Z';
        expect(await read({ to: 'no_show', until, allowed: true })).toEqual({ to: 'no_show', until, allowed: true });
        expect(await read({ to: 'paid', until, allowed: 'yes' })).toEqual({ to: 'paid', until, allowed: false });
        for (const nothing of [null, { to: 'cancelled', until, allowed: true }, { to: 'paid', until: null, allowed: true }]) expect(await read(nothing)).toBeNull();
    });

    test.each(['BOOKING_NOT_FOUND', 'BOOKING_FORBIDDEN'])('%s is the same 404: the answer does not tell that the booking exists', async (message) => {
        rpc.mockResolvedValue({ data: null, error: { message } });
        expect(await readBookingHistory(admin, BOOKING, 'u-1')).toBeNull();
        expect((await get()).status).toBe(404);
    });

    test('a database failure is a 500 without its text; a visitor is refused before any read', async () => {
        rpc.mockResolvedValue({ data: null, error: { message: 'relation booking_events does not exist' } });
        const failed = await get();
        expect(failed.status).toBe(500);
        expect(JSON.stringify(await failed.json())).not.toContain('booking_events');
        rpc.mockClear();
        jest.mocked(resolveRequestAuthContext).mockResolvedValue(new Response(null, { status: 401 }) as never);
        expect((await get()).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('the words of a cancellation message', () => {
    const base = { by: 'business', reason_code: 'mistake', reason_text: null, actorId: 'u-1', actorRole: 'manager', actorName: 'Айгуль', via: 'cabinet', bizSlug: 'salon' } as const;
    const parts = (change: object, audience: 'client' | 'team', locale: 'ru' | 'ky' | 'en' = 'ru') => cancellationParts({ ...base, ...change } as never, 'https://example.invalid', locale, audience);

    test('the client: asked for it, or no recorded reason', () => {
        expect(parts({ reason_code: 'client_asked' }, 'client')).toMatchObject({
            title: null, lines: [{ label: null, text: 'Запись отменена по вашей просьбе. Если вы не просили, напишите салону.' }], bookAgainUrl: 'https://example.invalid/b/salon',
        });
        expect(parts({ reason_code: null }, 'client')).toMatchObject({ title: 'Салон отменил запись', lines: [] });
        expect(parts({ bizSlug: null }, 'client').bookAgainUrl).toBeNull();
    });

    test('the client who cancelled, or whose booking the system released, reads the usual message', () => {
        for (const by of ['client', 'system']) expect(parts({ by, reason_code: null }, 'client')).toEqual({ title: null, lines: [], bookAgainUrl: null });
        expect(cancellationParts(null, '', 'ru', 'team').lines).toEqual([]);
    });

    test('the team: who and why, «не указана» for an old app, no reason line for a client', () => {
        expect(parts({ reason_code: null, actorName: null, actorRole: 'owner' }, 'team').lines).toEqual([{ label: 'Кто отменил', text: 'владелец' }, { label: 'Причина', text: 'не указана' }]);
        expect(parts({ by: 'client', actorRole: 'client', via: 'whatsapp', reason_code: null }, 'team').lines).toEqual([{ label: 'Кто отменил', text: 'клиент через WhatsApp' }]);
    });

    test.each(['ky', 'en'] as const)('%s has its own words', (locale) => {
        for (const audience of ['client', 'team'] as const) {
            expect(JSON.stringify(parts({}, audience, locale).lines)).not.toBe(JSON.stringify(parts({}, audience, 'ru').lines));
        }
    });
});
