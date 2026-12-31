import { NextResponse } from 'next/server';

import { serverBookingEn } from '@/app/_components/i18n/dictionaries/serverBooking.en';
import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import type { LoopOutcome } from '@/lib/assistant/assistantChatService';
import { AssistantLoopError } from '@/lib/assistant/assistantChatService';
import { CLIENT_ASSISTANT_SYSTEM_PROMPT } from '@/lib/assistant/clientAssistantPrompt';
import { CLIENT_ASSISTANT_TOOLS } from '@/lib/assistant/clientAssistantTools';
import { handleInbound, WHATSAPP_CHANNEL_NOTE, type HandlerDeps } from '@/lib/whatsappAssistant/handler';
import type { Contact, InboundLease, WhatsAppAssistantStore } from '@/lib/whatsappAssistant/store';

/*
 * «Запись через WhatsApp» (docs/assistant/WHATSAPP_ASSISTANT.md): one inbound message → the replies. The model is mocked
 * (runLoop); the tools run for real against mocked reads, so a propose_booking makes a real draft through the WhatsApp hook.
 */

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const BIZ = '00000000-0000-4000-8000-00000000b122';
const OTHER_BIZ = '00000000-0000-4000-8000-00000000b999';
const BRANCH = '00000000-0000-4000-8000-0000000000b1';
const SERVICE = '00000000-0000-4000-8000-0000000000c1';
const STAFF = '00000000-0000-4000-8000-0000000000d1';
const USAGE = '00000000-0000-4000-8000-0000000000aa';
const DRAFT = '00000000-0000-4000-8000-0000000000f1';
const BOOKING = '00000000-0000-4000-8000-000000000b01';
const ACCOUNT = '00000000-0000-4000-8000-0000000000e1';
const SENDER = '+996555000111';
const HASH = 'h'.repeat(64);
const NOW = Date.parse('2026-12-15T06:00:00Z');
const SALON = { biz_id: BIZ, slug: 'test-1', name: 'Тестовый бизнес 1', code: 'abc234' };

function page() {
    return {
        biz: { id: BIZ, slug: 'test-1', name: 'Тестовый бизнес 1', tz: 'Asia/Bishkek', description: null, address: 'ул. Ленина 1', phones: ['+996 555 123 456'], contact_phone: null, contact_whatsapp: null, website_url: null },
        branches: [{ id: BRANCH, name: 'Центр', address: 'ул. Ленина 1', inherit_business_contacts: true }],
        services: [{ id: SERVICE, name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 60, price_from: 800, price_to: 800, branch_id: BRANCH }],
        staff: [{ id: STAFF, full_name: 'Азамат', branch_id: BRANCH }],
        bookable: true,
    };
}

function lease(overrides: Partial<InboundLease> = {}): InboundLease {
    return {
        id: '00000000-0000-4000-8000-000000000101', lease_token: 'token', attempts: 1, phone_hash: HASH, sender: SENDER,
        kind: 'text', message_text: 'Хочу на стрижку завтра', button_id: null, profile_name: 'Айгерим', provider_timestamp: '2026-12-15T05:59:00.000Z',
        replies: null, ...overrides,
    };
}

const bound: Contact = { phone_hash: HASH, biz_id: BIZ, locale: 'ru', opted_out_at: null, last_inbound_at: '2026-12-15T05:00:00.000Z' };

function fakeStore(contact: Contact | null = bound) {
    return {
        contact: jest.fn(async () => (contact ? { ...contact } : null)),
        saveContact: jest.fn(async () => undefined),
        history: jest.fn(async () => []),
        saveHistory: jest.fn(async () => undefined),
        dropHistory: jest.fn(async () => undefined),
        salonByCode: jest.fn(async (code: string) => (code === SALON.code ? SALON : null)),
        salon: jest.fn(async (bizId: string) => (bizId === BIZ ? SALON : null)),
        // Null = a database without 20261231140000 (salonChoice.test.ts covers the list).
        chooseSalons: jest.fn(async () => null),
        reserve: jest.fn(async () => ({ kind: 'allowed', usageId: USAGE })),
        createDraft: jest.fn(async () => ({ id: DRAFT, expires_at: '2026-12-15T06:30:00Z' })),
        claimDraft: jest.fn(),
        finishDraft: jest.fn(async () => undefined),
        cancelDraft: jest.fn(async () => 'cancelled'),
        cancelOpenDrafts: jest.fn(async () => 1),
        hasOpenDraft: jest.fn(async () => false),
    };
}

const outcome = (overrides: Partial<LoopOutcome> = {}): LoopOutcome => ({
    stop: 'end_turn', cutOff: false, maxTokens: false, textSent: true, toolRounds: 0, completedCalls: 1,
    usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 1234, model: 'claude-opus-5-5', ...overrides,
});

type LoopParams = Parameters<HandlerDeps['runLoop']>[0];

function deps(store = fakeStore(), overrides: Partial<HandlerDeps> = {}) {
    const anonRpc = jest.fn(async (_name: string, args: Record<string, unknown>) => ({
        data: { slots: [{ staff_id: STAFF, branch_id: BRANCH, start_at: args.p_day ? '2026-12-16T04:00:00Z' : '2026-12-16T04:00:00Z', end_at: '2026-12-16T05:00:00Z' }], next_cursor: null },
        error: null,
    }));
    const query = () => {
        const q: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'in', 'gte', 'order', 'limit', 'is']) q[method] = () => q;
        q.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null });
        return q;
    };
    const value: HandlerDeps = {
        store: store as unknown as WhatsAppAssistantStore,
        admin: { from: jest.fn(() => query()) },
        anon: { from: jest.fn(() => query()), rpc: anonRpc } as unknown as HandlerDeps['anon'],
        origin: 'https://kelchi.kg',
        readSalonPage: jest.fn(async () => page() as never),
        readHours: jest.fn(async () => ({})),
        findOwner: jest.fn(async () => null),
        modelEnabled: () => true,
        model: 'claude-opus-5-5',
        createClient: () => ({}) as never,
        runLoop: jest.fn(async (params: LoopParams) => {
            params.emit({ event: 'delta', data: { text: 'Стрижка стоит **800 сом**.' } } as never);
            return outcome();
        }) as unknown as HandlerDeps['runLoop'],
        settle: jest.fn(async () => true),
        bookSignedIn: jest.fn(async () => ({ bookingId: BOOKING })),
        bookGuest: jest.fn(async () => ({ bookingId: BOOKING })),
        now: () => NOW,
        ...overrides,
    };
    return { deps: value, anonRpc };
}

const bodies = (result: { replies: Array<Record<string, unknown>> }) => result.replies.map((reply) =>
    reply.type === 'text' ? (reply.text as { body: string }).body : (reply.interactive as { body: { text: string } }).body.text);

describe('salon code and binding', () => {
    test('the first message with the code binds the number to the salon and greets', async () => {
        const store = fakeStore(null);
        const result = await handleInbound(deps(store).deps, lease({ message_text: 'Запись в «Тестовый бизнес 1» #k-abc234' }));
        expect(result).toMatchObject({ status: 'done', outcome: 'salon_bound' });
        expect(bodies(result)[0]).toContain('Тестовый бизнес 1');
        expect(store.saveContact).toHaveBeenCalledWith(expect.objectContaining({ phone_hash: HASH, biz_id: BIZ, locale: 'ru', opted_out_at: null }));
        // The reply goes to the sender's number, without «+».
        expect(result.replies[0]).toMatchObject({ messaging_product: 'whatsapp', to: '996555000111', type: 'text' });
    });

    test('an unknown code: says so and binds nothing', async () => {
        const store = fakeStore(null);
        const result = await handleInbound(deps(store).deps, lease({ message_text: '#k-zzzzzz' }));
        expect(result.outcome).toBe('code_unknown');
        expect(store.saveContact).toHaveBeenCalledWith(expect.objectContaining({ biz_id: null }));
    });

    test('a code of another salon switches and drops the open proposals of the old one', async () => {
        const store = fakeStore({ ...bound, biz_id: OTHER_BIZ });
        await handleInbound(deps(store).deps, lease({ message_text: '#k-abc234' }));
        expect(store.cancelOpenDrafts).toHaveBeenCalledWith(HASH, OTHER_BIZ);
        expect(store.saveContact).toHaveBeenCalledWith(expect.objectContaining({ biz_id: BIZ }));
    });

    test('no salon and no code: no «which salon?», no search by name, nothing answered (the inbox owns such numbers)', async () => {
        for (const contact of [null, { ...bound, biz_id: null }]) {
            const store = fakeStore(contact);
            const { deps: d } = deps(store);
            const result = await handleInbound(d, lease({ message_text: 'Тестовый бизнес 1' }));
            expect(result).toEqual({ replies: [], status: 'ignored', outcome: 'not_bound' });
            expect(store.salonByCode).not.toHaveBeenCalled();
            expect(d.runLoop).not.toHaveBeenCalled();
        }
    });

    test('a malformed list id is stale; a database without the salon choice: «другой салон» unbinds and points to the salon page as before', async () => {
        const store = fakeStore();
        expect((await handleInbound(deps(store).deps, lease({ kind: 'button', message_text: null, button_id: 'wa1:s:abc234' }))).outcome).toBe('stale_button');
        expect(store.salonByCode).not.toHaveBeenCalled();
        const switching = fakeStore();
        const result = await handleInbound(deps(switching).deps, lease({ message_text: 'Другой салон' }));
        expect(result.outcome).toBe('switch_salon');
        expect(bodies(result)[0]).toContain('Записаться через WhatsApp');
        expect(switching.cancelOpenDrafts).toHaveBeenCalledWith(HASH, BIZ);
        expect(switching.saveContact).toHaveBeenCalledWith(expect.objectContaining({ biz_id: null }));
    });

    test('the salon turned WhatsApp off (or lost its approval): unbound, told, no model call', async () => {
        const store = fakeStore({ ...bound, biz_id: OTHER_BIZ });
        const { deps: d } = deps(store);
        const result = await handleInbound(d, lease());
        expect(result.outcome).toBe('salon_off');
        expect(d.runLoop).not.toHaveBeenCalled();
        expect(store.reserve).not.toHaveBeenCalled();
    });
});

describe('STOP, START, non-text and language', () => {
    test('STOP: drafts and history go, nothing more is answered until START or a salon link', async () => {
        const store = fakeStore();
        const stopped = await handleInbound(deps(store).deps, lease({ message_text: 'СТОП' }));
        expect(stopped.outcome).toBe('stop');
        expect(store.cancelOpenDrafts).toHaveBeenCalledWith(HASH, null);
        expect(store.dropHistory).toHaveBeenCalledWith(HASH);
        expect(store.saveContact).toHaveBeenCalledWith(expect.objectContaining({ opted_out_at: new Date(NOW).toISOString(), biz_id: null }));

        const opted = fakeStore({ ...bound, biz_id: null, opted_out_at: '2026-12-15T05:00:00.000Z' });
        const { deps: d } = deps(opted);
        expect(await handleInbound(d, lease({ message_text: 'Привет' }))).toMatchObject({ status: 'ignored', outcome: 'opted_out', replies: [] });
        expect(await handleInbound(d, lease({ kind: 'other', message_text: null }))).toMatchObject({ status: 'ignored', replies: [] });
        expect(d.runLoop).not.toHaveBeenCalled();

        const restarted = await handleInbound(deps(fakeStore({ ...bound, biz_id: null, opted_out_at: '2026-12-15T05:00:00.000Z' })).deps, lease({ message_text: 'start' }));
        expect(restarted.outcome).toBe('start');
        const linked = fakeStore({ ...bound, biz_id: null, opted_out_at: '2026-12-15T05:00:00.000Z' });
        expect((await handleInbound(deps(linked).deps, lease({ message_text: '#k-abc234' }))).outcome).toBe('salon_bound');
        expect(linked.saveContact).toHaveBeenLastCalledWith(expect.objectContaining({ opted_out_at: null }));
    });

    test('media never reaches the assistant (the inbox keeps it); a stray one is ignored without a reply', async () => {
        const { deps: d } = deps();
        expect(await handleInbound(d, lease({ kind: 'other', message_text: null }))).toEqual({ replies: [], status: 'ignored', outcome: 'not_text' });
        expect(d.runLoop).not.toHaveBeenCalled();
    });

    test('the reply language follows the message: Kyrgyz and English texts', async () => {
        const ky = await handleInbound(deps(fakeStore(null)).deps, lease({ message_text: 'Саламатсызбы, жазылгым келет #k-abc234' }));
        const en = await handleInbound(deps(fakeStore(null)).deps, lease({ message_text: 'Hello, I want a haircut #k-abc234' }));
        const ru = await handleInbound(deps(fakeStore(null)).deps, lease({ message_text: 'Здравствуйте #k-abc234' }));
        expect(new Set([bodies(ky)[0], bodies(en)[0], bodies(ru)[0]]).size).toBe(3);
        // The salon name stays as the salon wrote it; the rest is English.
        expect(bodies(en)[0].replace('Тестовый бизнес 1', '')).not.toMatch(/[а-я]/i);
        expect(bodies(en)[0]).toMatch(/^Hello/);
    });

    test('a bare «нет» while a booking is proposed drops it without the model («отмена» is an inbox command)', async () => {
        const store = fakeStore();
        store.hasOpenDraft.mockResolvedValue(true);
        const { deps: d } = deps(store);
        const result = await handleInbound(d, lease({ message_text: 'нет' }));
        expect(result.outcome).toBe('drafts_cancelled');
        expect(store.cancelOpenDrafts).toHaveBeenCalledWith(HASH, BIZ);
        expect(d.runLoop).not.toHaveBeenCalled();
        for (const word of ['отмена', 'Отменить запись', 'cancel']) {
            expect((await handleInbound(d, lease({ message_text: word }))).outcome).toBe('drafts_cancelled');
        }
    });

    test('a bare «отмена» / «да» in a live conversation without a proposal goes to the model as text; no booking is touched', async () => {
        const store = fakeStore();
        const { deps: d } = deps(store);
        for (const word of ['отмена', 'да']) {
            const result = await handleInbound(d, lease({ message_text: word }));
            expect(result.status).toBe('done');
            expect(result.outcome).not.toBe('drafts_cancelled');
        }
        expect(store.cancelOpenDrafts).not.toHaveBeenCalled();
        expect(d.runLoop).toHaveBeenCalledTimes(2);
        expect(d.bookGuest).not.toHaveBeenCalled();
        expect(d.bookSignedIn).not.toHaveBeenCalled();
    });
});

describe('the model turn', () => {
    test('a surely Kyrgyz message: the model is told its language (B-112)', async () => {
        const { deps: d } = deps(fakeStore());
        await handleInbound(d, lease({ message_text: 'Эртең түштө чач алдырсам болобу?' }));
        expect(jest.mocked(d.runLoop).mock.calls[0][0].context).toContain('Write the whole answer in Kyrgyz');
    });

    test('the same engine as the salon page chat: frozen prompt and tools, the WhatsApp note after the breakpoint, the same quota', async () => {
        const store = fakeStore();
        store.history.mockResolvedValue([{ role: 'user', content: 'Привет' }, { role: 'assistant', content: 'Здравствуйте!' }]);
        const { deps: d } = deps(store);
        const result = await handleInbound(d, lease());
        expect(result).toMatchObject({ status: 'done', outcome: 'answered' });
        // WhatsApp bold is a single asterisk.
        expect(bodies(result)).toEqual(['Стрижка стоит *800 сом*.']);
        const params = jest.mocked(d.runLoop).mock.calls[0][0];
        expect(params.system).toBe(CLIENT_ASSISTANT_SYSTEM_PROMPT);
        expect(params.tools).toBe(CLIENT_ASSISTANT_TOOLS);
        expect(params.context).toContain(WHATSAPP_CHANNEL_NOTE);
        expect(params.context).not.toContain('Write the whole answer in Kyrgyz');
        expect(params.finishText?.('basканга чейин, 700 som')).toBe('басканга чейин, 700 сом');
        expect(params.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
        expect(store.reserve).toHaveBeenCalledWith(BIZ, HASH);
        expect(d.settle).toHaveBeenCalledWith(expect.objectContaining({ usageId: USAGE, bizId: BIZ, status: 'answered', costMicroUsd: 1234 }));
        expect(store.saveHistory).toHaveBeenCalledWith(HASH, BIZ, [
            { role: 'user', content: 'Привет' }, { role: 'assistant', content: 'Здравствуйте!' },
            { role: 'user', content: 'Хочу на стрижку завтра' }, { role: 'assistant', content: 'Стрижка стоит *800 сом*.' },
        ]);
    });

    test('quota refusals: the month and day limits answer with the salon link, a busy number is retried, nothing is settled', async () => {
        for (const [reason, expected] of [['client_month', 'client_month'], ['client_day', 'client_day'], ['salon_busy', 'salon_busy'], ['quota', 'refused_quota'], ['cost_cap', 'refused_cost_cap']] as const) {
            const store = fakeStore();
            store.reserve.mockResolvedValue({ kind: 'refused', reason } as never);
            const { deps: d } = deps(store);
            const result = await handleInbound(d, lease());
            expect(result).toMatchObject({ status: 'done', outcome: expected });
            expect(d.runLoop).not.toHaveBeenCalled();
            expect(d.settle).not.toHaveBeenCalled();
        }
        const monthStore = fakeStore();
        monthStore.reserve.mockResolvedValue({ kind: 'refused', reason: 'quota' } as never);
        expect(bodies(await handleInbound(deps(monthStore).deps, lease()))[0]).toContain('https://kelchi.kg/b/test-1');

        const busy = fakeStore();
        busy.reserve.mockResolvedValue({ kind: 'refused', reason: 'client_busy' } as never);
        expect(await handleInbound(deps(busy).deps, lease())).toMatchObject({ status: 'retry', outcome: 'client_busy', retryAfter: 30, replies: [] });
        const down = fakeStore();
        down.reserve.mockResolvedValue({ kind: 'unavailable' } as never);
        expect(await handleInbound(deps(down).deps, lease())).toMatchObject({ status: 'retry', retryAfter: 60 });
    });

    test('the deployment of the model is off or the salon is not bookable: the salon link, no reservation', async () => {
        const store = fakeStore();
        expect((await handleInbound(deps(store, { modelEnabled: () => false }).deps, lease())).outcome).toBe('model_disabled');
        expect((await handleInbound(deps(store, { readSalonPage: jest.fn(async () => ({ ...page(), bookable: false }) as never) }).deps, lease())).outcome).toBe('salon_not_bookable');
        expect(store.reserve).not.toHaveBeenCalled();
    });

    test('a model failure before any answer: settled as failed, a short apology; credits exhausted: unavailable', async () => {
        const empty = outcome({ textSent: false, completedCalls: 0, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } });
        const failing = deps(fakeStore(), { runLoop: jest.fn(async () => { throw new AssistantLoopError(Object.assign(new Error('overloaded'), { status: 529 }), empty); }) as never });
        expect((await handleInbound(failing.deps, lease())).outcome).toBe('model_failed');
        expect(failing.deps.settle).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', errorCode: 'model_failed' }));

        const broke = deps(fakeStore(), { runLoop: jest.fn(async () => { throw new AssistantLoopError(Object.assign(new Error('Your credit balance is too low to access the Anthropic API.'), { status: 400 }), empty); }) as never });
        expect((await handleInbound(broke.deps, lease())).outcome).toBe('provider_credit_exhausted');
        expect(broke.deps.settle).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', errorCode: 'provider_credit_exhausted' }));
    });

    test('propose_booking: a guest draft by phone (WhatsApp profile name, a secret) and a message with «Записаться» / «Отмена»', async () => {
        const store = fakeStore();
        const { deps: d, anonRpc } = deps(store, {
            runLoop: jest.fn(async (params: LoopParams) => {
                const tool = await params.executeTool('propose_booking', { service_ids: [SERVICE], staff_id: STAFF, branch_id: BRANCH, start_at: '2026-12-16T04:00:00Z' });
                expect(tool.isError).toBe(false);
                params.emit({ event: 'delta', data: { text: 'Подготовил запись, нажмите «Записаться».' } } as never);
                return outcome({ toolRounds: 1, completedCalls: 2 });
            }) as never,
        });
        const result = await handleInbound(d, lease());
        expect(result.outcome).toBe('answered_with_draft');
        expect(anonRpc).toHaveBeenCalledWith('get_free_slots_page_v1', expect.objectContaining({ p_biz_id: BIZ }));
        const created = store.createDraft.mock.calls[0][0] as { clientId: string | null; contact: { phone: string; name: string; secret: string } };
        expect(created).toMatchObject({ bizId: BIZ, phoneHash: HASH, clientId: null, contact: { phone: SENDER, name: 'Айгерим' } });
        expect(created.contact.secret).toMatch(/^[0-9a-f]{64}$/);
        const draft = result.replies[1] as { type: string; interactive: { body: { text: string }; action: { buttons: Array<{ reply: { id: string; title: string } }> } } };
        expect(draft.type).toBe('interactive');
        expect(draft.interactive.body.text).toContain('Стрижка');
        expect(draft.interactive.body.text).toContain('10:00–11:00');
        expect(draft.interactive.action.buttons.map((button) => button.reply)).toEqual([
            { id: `wa1:c:${DRAFT}`, title: 'Записаться' }, { id: `wa1:x:${DRAFT}`, title: 'Отмена' },
        ]);
    });

    test('a number owned by a Kelchi account: the draft is the account\'s, no guest contact', async () => {
        const store = fakeStore();
        const { deps: d } = deps(store, {
            findOwner: jest.fn(async () => ACCOUNT),
            runLoop: jest.fn(async (params: LoopParams) => {
                await params.executeTool('propose_booking', { service_ids: [SERVICE], staff_id: STAFF, branch_id: BRANCH, start_at: '2026-12-16T04:00:00Z' });
                return outcome({ toolRounds: 1, completedCalls: 2 });
            }) as never,
        });
        await handleInbound(d, lease());
        expect(store.createDraft).toHaveBeenCalledWith(expect.objectContaining({ clientId: ACCOUNT, contact: null }));
    });
});

describe('the buttons', () => {
    const claimed = (overrides: Record<string, unknown> = {}) => ({
        outcome: 'claimed', retry: false, bizId: BIZ, clientId: null,
        payload: { v: 1, kind: 'client', branch_id: BRANCH, staff_id: STAFF, start_at: '2026-12-16T04:00:00Z', services: [{ service_id: SERVICE, duration_min: 60 }] },
        summary: {}, contact: { phone: SENDER, name: 'Айгерим', secret: 's'.repeat(64) }, ...overrides,
    });
    const press = (id: string) => lease({ kind: 'button', message_text: null, button_id: id });

    test('«Записаться» on a guest draft books by phone with the draft id as the idempotency key; time, address, salon phone', async () => {
        const store = fakeStore();
        store.claimDraft.mockResolvedValue(claimed());
        const { deps: d } = deps(store);
        const result = await handleInbound(d, press(`wa1:c:${DRAFT}`));
        expect(result.outcome).toBe('booked');
        expect(d.bookGuest).toHaveBeenCalledWith({ requestId: DRAFT, guestSecret: 's'.repeat(64) }, expect.objectContaining({
            biz_id: BIZ, branch_id: BRANCH, staff_id: STAFF, start_at: '2026-12-16T04:00:00Z', service_id: SERVICE, client_name: 'Айгерим', client_phone: SENDER, client_locale: 'ru',
        }));
        expect(store.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, BOOKING);
        const text = bodies(result)[0];
        expect(text).toContain('10:00–11:00');
        expect(text).toContain('ул. Ленина 1');
        expect(text).toContain('+996 555 123 456');
        expect(text).not.toContain('/booking/');
        // The client chose this master themselves: the card has said it.
        expect(text).not.toContain('Мастер:');
    });

    test('nobody was chosen: the answer names the master who takes the client, not the one of the card', async () => {
        const store = fakeStore();
        const claim = claimed();
        store.claimDraft.mockResolvedValue({ ...claim, payload: { ...claim.payload, any_staff: true } });
        const other = '00000000-0000-4000-8000-0000000000d2';
        const { deps: d } = deps(store, {
            readSalonPage: jest.fn(async () => ({ ...page(), staff: [...page().staff, { id: other, full_name: 'Бакыт', branch_id: BRANCH }] }) as never),
            bookGuest: jest.fn(async () => ({ bookingId: BOOKING, staffId: other })),
        });
        const text = bodies(await handleInbound(d, press(`wa1:c:${DRAFT}`)))[0];
        expect(d.bookGuest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ staff_id: STAFF, any_staff: true }));
        expect(text).toContain('Мастер: Бакыт');
        expect(text).not.toContain('Азамат');
    });

    test('a signed-in owner of the number: the salon page command and a manage link; a number that changed hands is refused', async () => {
        const store = fakeStore();
        store.claimDraft.mockResolvedValue(claimed({ clientId: ACCOUNT, contact: null }));
        const { deps: d } = deps(store, { findOwner: jest.fn(async () => ACCOUNT) });
        const result = await handleInbound(d, press(`wa1:c:${DRAFT}`));
        expect(d.bookSignedIn).toHaveBeenCalledWith(expect.any(Request), { actorId: ACCOUNT, identity: { requestId: DRAFT } }, expect.objectContaining({ biz_id: BIZ }));
        // No funnel session header: booking_success is not counted twice.
        expect((jest.mocked(d.bookSignedIn).mock.calls[0][0] as Request).headers.get('x-funnel-session')).toBeNull();
        expect(bodies(result)[0]).toContain(`https://kelchi.kg/booking/${BOOKING}`);

        const moved = fakeStore();
        moved.claimDraft.mockResolvedValue(claimed({ clientId: ACCOUNT, contact: null }));
        const other = deps(moved, { findOwner: jest.fn(async () => null) });
        expect((await handleInbound(other.deps, press(`wa1:c:${DRAFT}`))).outcome).toBe('owner_changed');
        expect(other.deps.bookSignedIn).not.toHaveBeenCalled();
        expect(moved.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, null);
    });

    test('idempotency: a second press of a booked draft answers «already booked» and books nothing', async () => {
        const store = fakeStore();
        store.claimDraft.mockResolvedValue({ outcome: 'confirmed', bookingId: BOOKING, bizId: BIZ, clientId: null, summary: {} });
        const { deps: d } = deps(store);
        expect((await handleInbound(d, press(`wa1:c:${DRAFT}`))).outcome).toBe('draft_already_confirmed');
        expect(d.bookGuest).not.toHaveBeenCalled();
        for (const state of ['busy', 'expired', 'cancelled', 'not_found'] as const) {
            store.claimDraft.mockResolvedValue({ outcome: state });
            expect((await handleInbound(d, press(`wa1:c:${DRAFT}`))).outcome).toBe(state === 'busy' ? 'draft_busy' : state === 'expired' ? 'draft_expired' : `draft_${state}`);
        }
        // The platform switch went off after the proposal: no booking, the salon page instead.
        store.claimDraft.mockResolvedValue({ outcome: 'disabled' });
        expect((await handleInbound(d, press(`wa1:c:${DRAFT}`))).outcome).toBe('disabled');
        expect(d.bookGuest).not.toHaveBeenCalled();
    });

    test('the slot was taken meanwhile: released and told; an unknown outcome keeps the claim for the same retry', async () => {
        const store = fakeStore();
        store.claimDraft.mockResolvedValue(claimed());
        const taken = deps(store, { bookGuest: jest.fn(async () => NextResponse.json({ ok: false, error: 'booking_slot_unavailable' }, { status: 409 })) });
        expect((await handleInbound(taken.deps, press(`wa1:c:${DRAFT}`))).outcome).toBe('slot_taken');
        expect(store.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, null);

        const unknown = fakeStore();
        unknown.claimDraft.mockResolvedValue(claimed());
        const down = deps(unknown, { bookGuest: jest.fn(async () => NextResponse.json({ ok: false, error: 'service_unavailable' }, { status: 503 })) });
        expect((await handleInbound(down.deps, press(`wa1:c:${DRAFT}`))).outcome).toBe('booking_unavailable');
        expect(unknown.finishDraft).not.toHaveBeenCalled();
    });

    test('a limit of the number or of the account is told in its own words; the salon page, which would refuse too, is not offered', async () => {
        const guest = fakeStore({ ...bound, locale: 'en' });
        guest.claimDraft.mockResolvedValue(claimed());
        const over = deps(guest, { bookGuest: jest.fn(async () => NextResponse.json({ ok: false, error: 'guest_phone_business_limit', message: serverBookingRu['server.booking.guestPhoneBusinessLimit'] }, { status: 429 })) });
        const refused = await handleInbound(over.deps, press(`wa1:c:${DRAFT}`));
        expect([refused.outcome, bodies(refused)]).toEqual(['booking_limit', [serverBookingEn['server.booking.guestPhoneBusinessLimit']]]);
        expect(guest.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, null);

        const account = fakeStore();
        account.claimDraft.mockResolvedValue(claimed({ clientId: ACCOUNT, contact: null }));
        const signedIn = deps(account, {
            findOwner: jest.fn(async () => ACCOUNT),
            bookSignedIn: jest.fn(async () => NextResponse.json({ ok: false, error: 'client_daily_limit', message: serverBookingRu['server.booking.clientDailyLimit'] }, { status: 409 })),
        });
        expect(bodies(await handleInbound(signedIn.deps, press(`wa1:c:${DRAFT}`)))).toEqual([serverBookingRu['server.booking.clientDailyLimit']]);
    });

    test('«Отмена» cancels the draft; a foreign or malformed button id is a stale button', async () => {
        const store = fakeStore();
        const { deps: d } = deps(store);
        expect((await handleInbound(d, press(`wa1:x:${DRAFT}`))).outcome).toBe('draft_cancelled');
        expect(store.cancelDraft).toHaveBeenCalledWith(DRAFT, HASH);
        expect((await handleInbound(d, press('wa1:c:not-a-uuid'))).outcome).toBe('stale_button');
        expect(store.claimDraft).not.toHaveBeenCalled();
    });
});
