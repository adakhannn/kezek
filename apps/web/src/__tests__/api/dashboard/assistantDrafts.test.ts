/**
 * POST /api/dashboard/assistant/drafts/[id]/confirm and …/cancel (docs/api/BUSINESS_WORKFLOWS.md, docs/assistant/
 * ASSISTANT.md §v2): the human's «Записать» books through the dashboard booking command (create_internal_booking_request,
 * the person's id as the actor, the draft id as the idempotency key); a draft of another business or person is 404, an
 * expired one 410, a taken slot 409 assistant_slot_taken with the draft released for another try, a repeated confirm
 * answers the same booking and never books twice, a new client needs the phone the human types.
 */
import { POST as cancelPOST } from '@/app/api/dashboard/assistant/drafts/[id]/cancel/route';
import { POST as confirmPOST } from '@/app/api/dashboard/assistant/drafts/[id]/confirm/route';
import { bookingInputOf, guestBookingName, normalizeClientName, normalizeContactPhone } from '@/lib/assistant/assistantDraftService';
import { BizAccessError } from '@/lib/authDiagnostics';

jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({ checkVerifiedPrincipalRateLimit: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { getBizContextForManagers } = jest.requireMock('@/lib/authBiz');
const { getServiceClient } = jest.requireMock('@/lib/supabaseService');
const { checkVerifiedPrincipalRateLimit } = jest.requireMock('@/lib/rateLimit');

const DRAFT = '88888888-8888-4888-8888-888888888888';
const BOOKING = '99999999-9999-4999-8999-999999999999';
const BIZ = '11111111-1111-4111-8111-111111111111';
const BRANCH = '33333333-3333-4333-8333-333333333333';
const SVC = '55555555-5555-4555-8555-555555555551';
const SVC2 = '55555555-5555-4555-8555-555555555552';
const STAFF = '66666666-6666-4666-8666-666666666661';
const ACCOUNT = '77777777-7777-4777-8777-777777777777';
const ENV = { ...process.env };

const payload = (client: unknown = { kind: 'account', account_id: ACCOUNT }, services = [{ service_id: SVC, duration_min: 60 }]) => ({
    v: 1, branch_id: BRANCH, staff_id: STAFF, start_at: '2026-12-17T08:00:00Z', end_at: '2026-12-17T09:00:00Z', services, client,
});

type Answer = { data?: unknown; error?: unknown };
let answers: Record<string, Answer | ((args: Record<string, unknown>) => Answer)>;
const rpc = jest.fn((name: string, args: Record<string, unknown>) => {
    const entry = answers[name];
    const answer = typeof entry === 'function' ? entry(args) : entry ?? { data: null, error: null };
    const result = Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
    // The booking command is called with .abortSignal() (callBookingCommand), the draft functions are awaited directly.
    return Object.assign(result, { abortSignal: () => result });
});
const calls = (name: string) => rpc.mock.calls.filter(([n]) => n === name).map(([, args]) => args);

const confirm = (body: unknown = {}, id = DRAFT) => confirmPOST(new Request(`http://localhost/api/dashboard/assistant/drafts/${id}/confirm`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}), { params: Promise.resolve({ id }) });
const cancel = (id = DRAFT) => cancelPOST(new Request(`http://localhost/api/dashboard/assistant/drafts/${id}/cancel`, { method: 'POST' }),
    { params: Promise.resolve({ id }) });

beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...ENV, ASSISTANT_ENABLED: 'true', CABINET_ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'test-key-not-real' };
    getBizContextForManagers.mockResolvedValue({ supabase: {}, userId: 'user-1', bizId: BIZ, business: { id: BIZ, tz: 'Asia/Bishkek' } });
    getServiceClient.mockReturnValue({ rpc });
    checkVerifiedPrincipalRateLimit.mockResolvedValue({ success: true });
    answers = {
        assistant_claim_booking_draft: { data: { outcome: 'claimed', payload: payload(), contact: null, retry: false } },
        assistant_finish_booking_draft: { data: { outcome: 'confirmed' } },
        create_internal_booking_request: { data: { booking_id: BOOKING, confirmed: true } },
        assistant_cancel_booking_draft: { data: { outcome: 'cancelled' } },
        assistant_quota: { data: { enabled: true, used: 3, quota: 10, plan_code: 'start', resets_at: null, exhausted_reason: null } },
    };
});

afterAll(() => { process.env = ENV; });

describe('confirm', () => {
    test('books through the dashboard booking command with the person as the actor and the draft id as the key', async () => {
        const response = await confirm();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, booking_id: BOOKING, already_confirmed: false });
        expect(calls('assistant_claim_booking_draft')).toEqual([{ p_id: DRAFT, p_biz: BIZ, p_actor: 'user-1', p_contact: null }]);
        expect(calls('create_internal_booking_request')).toEqual([{
            p_request_id: DRAFT,
            p_actor_id: 'user-1',
            p_payload: {
                mode: 'simple', biz_id: BIZ, branch_id: BRANCH, staff_id: STAFF, start_at: '2026-12-17T08:00:00Z',
                service_id: SVC, duration_min: 60, client_id: ACCOUNT, client_name: null, client_phone: null,
            },
        }]);
        expect(calls('assistant_finish_booking_draft')).toEqual([{ p_id: DRAFT, p_biz: BIZ, p_actor: 'user-1', p_booking_id: BOOKING }]);
        expect(checkVerifiedPrincipalRateLimit).toHaveBeenCalledWith(expect.anything(), '/api/dashboard/assistant/drafts',
            { userId: 'user-1', bizId: BIZ }, { maxRequests: 20, windowMs: 60_000 });
    });

    test('a draft of another business or another person is 404 and books nothing', async () => {
        answers.assistant_claim_booking_draft = { data: { outcome: 'not_found' } };
        const response = await confirm();
        expect(response.status).toBe(404);
        expect((await response.json()).error).toBe('assistant_draft_not_found');
        expect(calls('create_internal_booking_request')).toEqual([]);
        // The scope sent to SQL is always the session's business and person.
        expect(calls('assistant_claim_booking_draft')[0]).toMatchObject({ p_biz: BIZ, p_actor: 'user-1' });
    });

    test('a malformed id is 404 without any call', async () => {
        const response = await confirm({}, 'not-a-uuid');
        expect(response.status).toBe(404);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('an expired draft is 410', async () => {
        answers.assistant_claim_booking_draft = { data: { outcome: 'expired' } };
        const response = await confirm();
        expect(response.status).toBe(410);
        expect((await response.json()).error).toBe('assistant_draft_expired');
        expect(calls('create_internal_booking_request')).toEqual([]);
    });

    test('a double confirm: the second answers the same booking and books nothing more', async () => {
        let claimed = false;
        answers.assistant_claim_booking_draft = () => {
            if (claimed) return { data: { outcome: 'confirmed', booking_id: BOOKING } };
            claimed = true;
            return { data: { outcome: 'claimed', payload: payload(), contact: null } };
        };
        const [first, second] = [await confirm(), await confirm()];
        expect((await first.json()).booking_id).toBe(BOOKING);
        expect(await second.json()).toEqual({ ok: true, booking_id: BOOKING, already_confirmed: true });
        expect(calls('create_internal_booking_request')).toHaveLength(1);
    });

    test('a confirm while another is running is 409 busy', async () => {
        answers.assistant_claim_booking_draft = { data: { outcome: 'busy' } };
        const response = await confirm();
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe('assistant_draft_busy');
        expect(calls('create_internal_booking_request')).toEqual([]);
    });

    test('a taken slot: 409 assistant_slot_taken, the draft is released (kept) for another try', async () => {
        answers.create_internal_booking_request = { error: { message: 'time slot is already booked', code: 'P0001' } };
        const response = await confirm();
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe('assistant_slot_taken');
        expect(calls('assistant_finish_booking_draft')).toEqual([{ p_id: DRAFT, p_biz: BIZ, p_actor: 'user-1', p_booking_id: null }]);
    });

    test('an unknown outcome (503: no result) keeps the claim, so a later confirm repeats the same idempotent request', async () => {
        answers.create_internal_booking_request = { data: null };
        const response = await confirm();
        expect(response.status).toBe(503);
        expect(calls('assistant_finish_booking_draft')).toEqual([]);
    });

    test('a final failure (503: PostgreSQL answered an unmapped error with a code) releases the draft for another try', async () => {
        answers.create_internal_booking_request = { error: { message: 'boom', code: 'XX000' } };
        const response = await confirm();
        expect(response.status).toBe(503);
        expect(calls('assistant_finish_booking_draft')).toEqual([{ p_id: DRAFT, p_biz: BIZ, p_actor: 'user-1', p_booking_id: null }]);
    });

    test('the plan lost the assistant since the draft was made: 503 assistant_unavailable, nothing claimed', async () => {
        answers.assistant_quota = { data: { enabled: false, used: 0, quota: 0 } };
        const response = await confirm();
        expect(response.status).toBe(503);
        expect((await response.json()).error).toBe('assistant_unavailable');
        expect(calls('assistant_claim_booking_draft')).toEqual([]);
        expect(calls('assistant_quota')).toEqual([{ p_biz: BIZ, p_actor: 'user-1' }]);
    });

    test('another refusal of the booking command is passed through and releases the draft', async () => {
        answers.create_internal_booking_request = { error: { message: 'BOOKING_FORBIDDEN', code: '42501' } };
        const response = await confirm();
        expect(response.status).toBe(403);
        expect(calls('assistant_finish_booking_draft')[0].p_booking_id).toBeNull();
    });

    test('a new client: the phone and the full name the human confirmed go to the claim and the booking, not the model text', async () => {
        answers.assistant_claim_booking_draft = (args) => ({ data: { outcome: 'claimed', payload: payload({ kind: 'new', name: 'Жылдыз' }), contact: args.p_contact } });
        const response = await confirm({ client_phone: '0555 12-34-56', client_name: '  Жылдыз   Осмонова ' });
        expect(response.status).toBe(200);
        expect(calls('assistant_claim_booking_draft')[0].p_contact).toEqual({ phone: '+996555123456', name: 'Жылдыз Осмонова' });
        expect(calls('create_internal_booking_request')[0].p_payload).toMatchObject({
            client_id: null, client_name: 'Жылдыз Осмонова', client_phone: '+996555123456',
        });
    });

    test('a new client without a phone: 400, the draft is released', async () => {
        answers.assistant_claim_booking_draft = { data: { outcome: 'claimed', payload: payload({ kind: 'new', name: 'Жылдыз' }), contact: null } };
        const response = await confirm();
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('assistant_phone_required');
        expect(calls('create_internal_booking_request')).toEqual([]);
        expect(calls('assistant_finish_booking_draft')[0].p_booking_id).toBeNull();
    });

    test('a new client without a confirmed name: 400 assistant_name_invalid, the draft is released', async () => {
        answers.assistant_claim_booking_draft = { data: { outcome: 'claimed', payload: payload({ kind: 'new', name: 'Жылдыз' }), contact: { phone: '+996555123456' } } };
        const response = await confirm({ client_phone: '+996555123456' });
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('assistant_name_invalid');
        expect(calls('create_internal_booking_request')).toEqual([]);
        expect(calls('assistant_finish_booking_draft')[0].p_booking_id).toBeNull();
    });

    test('an invalid name is 400 before the draft is touched', async () => {
        for (const name of ['Жылдыз 0555', 'a@b', '', 'x'.repeat(61), '-Жылдыз']) {
            const response = await confirm({ client_phone: '+996555123456', client_name: name });
            expect(response.status).toBe(400);
            expect((await response.json()).error).toBe('assistant_name_invalid');
        }
        expect(rpc).not.toHaveBeenCalled();
        expect(normalizeClientName("Д'Артаньян Осмон-кызы")).toBe("Д'Артаньян Осмон-кызы");
    });

    test('an invalid phone is 400 before the draft is touched', async () => {
        const response = await confirm({ client_phone: '12' });
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('assistant_phone_invalid');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('auth: 401 signed out, 403 not a manager, 503 role lookup failed, 503 when the assistant is off', async () => {
        getBizContextForManagers.mockRejectedValueOnce(new BizAccessError('NOT_AUTHENTICATED', 'no session'));
        expect((await confirm()).status).toBe(401);
        getBizContextForManagers.mockRejectedValueOnce(new BizAccessError('NO_BIZ_ACCESS', 'no'));
        expect((await confirm()).status).toBe(403);
        getBizContextForManagers.mockRejectedValueOnce(new BizAccessError('SERVICE_UNAVAILABLE', 'down'));
        expect((await confirm()).status).toBe(503);
        process.env.ASSISTANT_ENABLED = 'false';
        const off = await confirm();
        expect(off.status).toBe(503);
        expect((await off.json()).error).toBe('assistant_unavailable');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('the per-person budget: 429', async () => {
        checkVerifiedPrincipalRateLimit.mockResolvedValueOnce({ success: false, retryAfter: 30 });
        const response = await confirm();
        expect(response.status).toBe(429);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('cancel', () => {
    test('marks the draft cancelled for this business and person', async () => {
        const response = await cancel();
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, status: 'cancelled' });
        expect(calls('assistant_cancel_booking_draft')).toEqual([{ p_id: DRAFT, p_biz: BIZ, p_actor: 'user-1' }]);
    });

    test('a confirmed draft cannot be cancelled here (409 with the booking), a foreign one is 404', async () => {
        answers.assistant_cancel_booking_draft = { data: { outcome: 'confirmed', booking_id: BOOKING } };
        const confirmed = await cancel();
        expect(confirmed.status).toBe(409);
        expect((await confirmed.json()).details).toEqual({ booking_id: BOOKING });
        answers.assistant_cancel_booking_draft = { data: { outcome: 'not_found' } };
        expect((await cancel()).status).toBe(404);
    });
});

describe('helpers', () => {
    test('phones: local Kyrgyz numbers become E.164, garbage is refused', () => {
        expect(normalizeContactPhone('0555 12-34-56')).toBe('+996555123456');
        expect(normalizeContactPhone('996555123456')).toBe('+996555123456');
        expect(normalizeContactPhone('+7 (912) 345-67-89')).toBe('+79123456789');
        expect(normalizeContactPhone('12')).toBeNull();
    });

    test('a guest whose card name is a phone or empty is booked under the dashboard\'s «Без имени», never the phone', () => {
        expect(guestBookingName('0555 000 111')).toBe('Без имени');
        expect(guestBookingName('')).toBe('Без имени');
        expect(guestBookingName(' Айгуль ')).toBe('Айгуль');
        const input = bookingInputOf(BIZ, payload({ kind: 'guest', name: '', phone: '+996700000222' }) as never, null);
        expect(input).toMatchObject({ client_name: 'Без имени', client_phone: '+996700000222' });
    });

    test('several services become a complex booking in order', () => {
        const input = bookingInputOf(BIZ, payload({ kind: 'guest', name: 'Айгуль', phone: '+996700000222' },
            [{ service_id: SVC, duration_min: 60 }, { service_id: SVC2, duration_min: 90 }]) as never, null);
        expect(input).toMatchObject({
            mode: 'complex', client_id: null, client_name: 'Айгуль', client_phone: '+996700000222',
            services: [{ service_id: SVC, duration_min: 60, order_index: 0 }, { service_id: SVC2, duration_min: 90, order_index: 1 }],
        });
    });
});

describe('X-Kezek-Biz-Id: the business on screen', () => {
    const OTHER = '22222222-2222-4222-8222-222222222222';
    const post = (action: 'confirm' | 'cancel', biz: string) => {
        const req = new Request(`http://localhost/api/dashboard/assistant/drafts/${DRAFT}/${action}`, {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-kezek-biz-id': biz }, body: '{}',
        });
        const context = { params: Promise.resolve({ id: DRAFT }) };
        return action === 'confirm' ? confirmPOST(req, context) : cancelPOST(req, context);
    };

    test('another business: 409 business_mismatch, the draft is not touched', async () => {
        for (const action of ['confirm', 'cancel'] as const) {
            const response = await post(action, OTHER);
            expect(response.status).toBe(409);
            expect(await response.json()).toMatchObject({ ok: false, error: 'business_mismatch' });
        }
        expect(rpc).not.toHaveBeenCalled();
        expect(checkVerifiedPrincipalRateLimit).not.toHaveBeenCalled();
    });

    test('the same business: confirmed as before', async () => {
        const response = await post('confirm', BIZ);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ ok: true, booking_id: BOOKING });
    });
});

test('the owner switched «Помощник» off: nothing is booked, a draft can still be dropped (docs/BUSINESS_SECTIONS.md)', async () => {
    getServiceClient.mockReturnValue({ rpc, from: () => ({ select: () => ({ eq: async () => ({ data: [{ section: 'assistant', is_on: false }], error: null }) }) }) });
    const refused = await confirm();
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe('section_off');
    expect(calls('assistant_claim_booking_draft')).toEqual([]);
    expect((await cancel()).status).toBe(200);
});
