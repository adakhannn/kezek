import { NextResponse } from 'next/server';

import type { LoopOutcome } from '@/lib/assistant/assistantChatService';
import { AssistantLoopError } from '@/lib/assistant/assistantChatService';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { handleInbound, type HandlerDeps } from '@/lib/whatsappAssistant/handler';
import type { Contact, InboundLease, SalonChoice, WhatsAppAssistantStore, WhatsAppPayload } from '@/lib/whatsappAssistant/store';
import { createWhatsAppAssistantStore } from '@/lib/whatsappAssistant/store';
import { runWhatsAppAssistantWorker } from '@/lib/whatsappAssistant/worker';

/*
 * Golden payloads of «Запись через WhatsApp» (docs/assistant/TELEGRAM_ASSISTANT.md, step 1): the exact Cloud API bodies, the
 * contact rows and the database calls of every answer, in ru, ky and en. Recorded before the conversation core moved to
 * src/lib/bookingChat: live WhatsApp must stay byte-identical, whatever the other channels need. A wording change on
 * purpose updates the snapshot in the same commit; a change of the core must not.
 */

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const BIZ = '00000000-0000-4000-8000-00000000b122';
const OTHER = '00000000-0000-4000-8000-00000000b999';
const BRANCH = '00000000-0000-4000-8000-0000000000b1';
const BRANCH_2 = '00000000-0000-4000-8000-0000000000b2';
const SERVICE = '00000000-0000-4000-8000-0000000000c1';
const STAFF = '00000000-0000-4000-8000-0000000000d1';
const USAGE = '00000000-0000-4000-8000-0000000000aa';
const DRAFT = '00000000-0000-4000-8000-0000000000f1';
const BOOKING = '00000000-0000-4000-8000-000000000b01';
const ACCOUNT = '00000000-0000-4000-8000-0000000000e1';
const SENDER = '+996555000111';
const HASH = 'a'.repeat(64);
const NOW = Date.parse('2026-12-15T06:00:00Z');
const LOCALES: ReportsLocale[] = ['ru', 'ky', 'en'];
const SALON = { biz_id: BIZ, slug: 'test-1', name: 'Тестовый бизнес 1', code: 'abc234' };
const CHOICES: SalonChoice[] = [
    { biz_id: OTHER, name: 'Студия красоты и здоровья «Айгерим»', address: 'ул. Курманжан Датка, 1, второй этаж, вход со двора', past: true },
    { biz_id: BIZ, name: 'Beauty Box', address: null, past: false },
    { biz_id: USAGE, name: 'Барбер 💈', address: 'ул. Ленина 1', past: false },
];

const page = (price = [800, 800], branches = 1) => ({
    biz: { id: BIZ, slug: 'test-1', name: SALON.name, tz: 'Asia/Bishkek', description: null, address: 'ул. Ленина 1', phones: ['+996 555 123 456'], contact_phone: null, contact_whatsapp: null, website_url: null },
    branches: [{ id: BRANCH, name: 'Центр', address: 'ул. Ленина 1', inherit_business_contacts: true }, { id: BRANCH_2, name: 'Запад', address: null, inherit_business_contacts: true }].slice(0, branches),
    services: [{ id: SERVICE, name_ru: 'Стрижка', name_ky: 'Чач алуу', name_en: 'Haircut', duration_min: 60, price_from: price[0], price_to: price[1], branch_id: BRANCH }],
    staff: [{ id: STAFF, full_name: 'Азамат', branch_id: BRANCH }],
    bookable: true,
});

const outcome = (overrides: Partial<LoopOutcome> = {}): LoopOutcome => ({
    stop: 'end_turn', cutOff: false, maxTokens: false, textSent: true, toolRounds: 0, completedCalls: 1,
    usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 1234, model: 'claude-opus-5-5', ...overrides,
});
type LoopParams = Parameters<HandlerDeps['runLoop']>[0];
const loop = (run: (params: LoopParams) => Promise<LoopOutcome>) => jest.fn(run) as unknown as HandlerDeps['runLoop'];
const answering = (text: string, extra: Partial<LoopOutcome> = {}) => loop(async (params) => {
    if (text) params.emit({ event: 'delta', data: { text } } as never);
    return outcome(extra);
});
const proposing = loop(async (params) => {
    await params.executeTool('propose_booking', { service_ids: [SERVICE], staff_id: STAFF, branch_id: BRANCH, start_at: '2026-12-16T04:00:00Z' });
    params.emit({ event: 'delta', data: { text: 'Подготовил запись на **10:00**.' } } as never);
    return outcome({ toolRounds: 1, completedCalls: 2 });
});

type Scene = {
    contact?: Partial<Contact> | null;
    lease: Partial<InboundLease>;
    store?: Record<string, unknown>;
    deps?: Partial<HandlerDeps>;
};

async function play(locale: ReportsLocale, scene: Scene) {
    const saved: unknown[] = [];
    const history: unknown[] = [];
    const drafts: unknown[] = [];
    const contact: Contact | null = scene.contact === null ? null
        : { phone_hash: HASH, biz_id: BIZ, locale, opted_out_at: null, last_inbound_at: '2026-12-15T05:00:00.000Z', choosing_until: null, ...scene.contact };
    const store = {
        contact: async () => (contact ? { ...contact } : null),
        saveContact: async (value: unknown) => { saved.push({ ...(value as object) }); },
        history: async () => [{ role: 'user', content: 'Салам' }, { role: 'assistant', content: 'Саламатсызбы!' }],
        saveHistory: async (...args: unknown[]) => { history.push(args); },
        dropHistory: async () => undefined,
        salonByCode: async (code: string) => (code === SALON.code ? SALON : null),
        salon: async (bizId: string) => (bizId === BIZ ? SALON : null),
        salonAvailable: async () => true,
        chooseSalons: async () => ({ limited: false, salons: CHOICES }),
        reserve: async () => ({ kind: 'allowed', usageId: USAGE }),
        createDraft: async (params: { contact: { secret: string } | null }) => {
            drafts.push({ ...params, contact: params.contact ? { ...params.contact, secret: params.contact.secret.length } : null });
            return { id: DRAFT, expires_at: '2026-12-15T06:30:00Z' };
        },
        claimDraft: async () => claimed(),
        finishDraft: async () => undefined,
        cancelDraft: async () => 'cancelled',
        cancelOpenDrafts: async () => 1,
        hasOpenDraft: async () => false,
        ...scene.store,
    };
    const reads: unknown[] = [];
    const query = (table: string) => {
        const q: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'in', 'gte', 'order', 'limit', 'is']) q[method] = (...args: unknown[]) => { reads.push([table, method, ...args]); return q; };
        q.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null });
        return q;
    };
    let context = '';
    const runLoop = scene.deps?.runLoop ?? answering('Стрижка стоит **800 сом**.\n\n\n# Время\n- 10:00');
    const deps = {
        store: store as unknown as WhatsAppAssistantStore,
        admin: { from: query },
        anon: {
            from: () => { const silent = query('anon'); return silent; },
            rpc: async () => ({ data: { slots: [{ staff_id: STAFF, branch_id: BRANCH, start_at: '2026-12-16T04:00:00Z', end_at: '2026-12-16T05:00:00Z' }], next_cursor: null }, error: null }),
        },
        origin: 'https://kezek.vercel.app',
        readSalonPage: async () => page(),
        readHours: async () => ({}),
        findOwner: async () => null,
        modelEnabled: () => true,
        model: 'claude-opus-5-5',
        createClient: () => ({}),
        settle: async () => true,
        bookSignedIn: async () => ({ bookingId: BOOKING }),
        bookGuest: async () => ({ bookingId: BOOKING }),
        now: () => NOW,
        ...scene.deps,
        runLoop: ((params: LoopParams) => { context = params.context; return runLoop(params); }) as HandlerDeps['runLoop'],
    } as unknown as HandlerDeps;
    const result = await handleInbound(deps, {
        id: '00000000-0000-4000-8000-000000000101', lease_token: 'token', attempts: 1, phone_hash: HASH, sender: SENDER, kind: 'text',
        message_text: null, button_id: null, profile_name: 'Айгерим 🌸', provider_timestamp: '2026-12-15T05:59:00.000Z', replies: null, ...scene.lease,
    });
    const bookings = reads.filter((read) => (read as string[])[0] === 'bookings');
    return { result, saved, ...(history.length ? { history } : {}), ...(drafts.length ? { drafts } : {}), ...(context ? { context } : {}), ...(bookings.length ? { bookings } : {}) };
}

const claimed = (overrides: Record<string, unknown> = {}) => ({
    outcome: 'claimed', retry: false, bizId: BIZ, clientId: null,
    payload: { v: 1, kind: 'client', branch_id: BRANCH, staff_id: STAFF, start_at: '2026-12-16T04:00:00Z', services: [{ service_id: SERVICE, duration_min: 60 }] },
    summary: {}, contact: { phone: SENDER, name: 'Айгерим', secret: 's'.repeat(64) }, ...overrides,
});
const press = (button_id: string): Partial<InboundLease> => ({ kind: 'button', button_id });
const refused = (reason: string) => ({ reserve: async () => ({ kind: 'refused', reason }) });
const empty = outcome({ textSent: false, completedCalls: 0, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } });
const CHOOSING = { choosing_until: new Date(NOW + 10 * 60_000).toISOString() };
// Digits only: the language stays the conversation's, so every scene is told in all three languages.
const SAY = { message_text: '12' };
const switchWord: Record<ReportsLocale, string> = { ru: 'другое заведение', ky: 'башка жер', en: 'another business' };

const SCENES: Record<string, (locale: ReportsLocale) => Scene> = {
    'greeting by the link': () => ({ contact: { biz_id: null }, lease: { message_text: '#k-abc234' } }),
    'unknown code': () => ({ lease: { message_text: '#k-zzzzzz' } }),
    'stop': () => ({ lease: { message_text: 'stop' } }),
    'start, bound': () => ({ lease: { message_text: '12 #k-abc234' }, contact: { opted_out_at: '2026-12-15T05:00:00.000Z' } }),
    'start, not bound': (locale) => ({ contact: { biz_id: null, opted_out_at: '2026-12-15T05:00:00.000Z' }, lease: { message_text: { ru: 'старт', ky: 'баштоо', en: 'start' }[locale] } }),
    'opted out': () => ({ contact: { opted_out_at: '2026-12-15T05:00:00.000Z' }, lease: SAY }),
    'not bound': () => ({ contact: null, lease: SAY }),
    'business off': () => ({ contact: { biz_id: OTHER }, lease: SAY }),
    'answer': () => ({ lease: SAY }),
    'answer refused': () => ({ lease: SAY, deps: { runLoop: answering('', { stop: 'refusal', textSent: false }) } }),
    'answer cut off': () => ({ lease: SAY, deps: { runLoop: answering('Часть ответа', { cutOff: true }) } }),
    'proposal': () => ({ lease: SAY, deps: { runLoop: proposing } }),
    'proposal, price range and branches': () => ({ lease: SAY, deps: { runLoop: proposing, readSalonPage: async () => page([800, 1500], 2) as never } }),
    'proposal of an account': () => ({ lease: SAY, deps: { runLoop: proposing, findOwner: async () => ACCOUNT } }),
    'proposal without a profile name': () => ({ lease: { ...SAY, profile_name: '🌸' }, deps: { runLoop: proposing } }),
    'my bookings of a guest': () => ({ lease: SAY, deps: { runLoop: loop(async (params) => { await params.executeTool('my_bookings', {}); return outcome({ textSent: false }); }) } }),
    'my bookings of an account': () => ({ lease: SAY, deps: { findOwner: async () => ACCOUNT, runLoop: loop(async (params) => { await params.executeTool('my_bookings', {}); return outcome({ textSent: false }); }) } }),
    'model off': () => ({ lease: SAY, deps: { modelEnabled: () => false } }),
    'model failed': () => ({ lease: SAY, deps: { runLoop: loop(async () => { throw new AssistantLoopError(new Error('overloaded'), empty); }) } }),
    'quota': () => ({ lease: SAY, store: refused('quota') }),
    'business busy': () => ({ lease: SAY, store: refused('salon_busy') }),
    'client busy': () => ({ lease: SAY, store: refused('client_busy') }),
    'month limit': () => ({ lease: SAY, store: refused('client_month') }),
    'day limit': () => ({ lease: SAY, store: refused('client_day') }),
    'no to a proposal': (locale) => ({ lease: { message_text: { ru: 'нет', ky: 'жок', en: 'no' }[locale] }, store: { hasOpenDraft: async () => true } }),
    'list': (locale) => ({ lease: { message_text: switchWord[locale] } }),
    'list, not bound': (locale) => ({ contact: { biz_id: null }, lease: { message_text: switchWord[locale] } }),
    'list, none': (locale) => ({ lease: { message_text: switchWord[locale] }, store: { chooseSalons: async () => ({ limited: false, salons: [] }) } }),
    'list, limited': (locale) => ({ lease: { message_text: switchWord[locale] }, store: { chooseSalons: async () => ({ limited: true, salons: [] }) } }),
    'list, old database': (locale) => ({ lease: { message_text: switchWord[locale] }, store: { chooseSalons: async () => null } }),
    'search': () => ({ contact: CHOOSING, lease: { message_text: 'beauty' } }),
    'search, nothing': () => ({ contact: CHOOSING, lease: { message_text: 'beauty' }, store: { chooseSalons: async () => ({ limited: false, salons: [] }) } }),
    'choice, yes': () => ({ contact: CHOOSING, lease: { message_text: 'ok' } }),
    'choice, no': () => ({ contact: CHOOSING, lease: { message_text: 'no' } }),
    'choice, no, not bound': () => ({ contact: { ...CHOOSING, biz_id: null }, lease: { message_text: 'no' } }),
    'choice, a question': () => ({ contact: CHOOSING, lease: { message_text: '12?' } }),
    'tap on a row': () => ({ lease: press(`wa1:s:${BIZ}`) }),
    'tap on a row, off': () => ({ lease: press(`wa1:s:${BIZ}`), store: { salonAvailable: async () => false } }),
    'tap, late': () => ({ lease: { ...press(`wa1:s:${BIZ}`), provider_timestamp: '2026-12-15T04:00:00.000Z' } }),
    'stale button': () => ({ lease: press('wa1:c:abc') }),
    'booked, guest': () => ({ lease: press(`wa1:c:${DRAFT}`) }),
    'booked, guest, no phone and address': () => ({ lease: press(`wa1:c:${DRAFT}`), deps: { readSalonPage: async () => null } }),
    'booked, account': () => ({ lease: press(`wa1:c:${DRAFT}`), store: { claimDraft: async () => claimed({ clientId: ACCOUNT, contact: null }) }, deps: { findOwner: async () => ACCOUNT } }),
    'account changed': () => ({ lease: press(`wa1:c:${DRAFT}`), store: { claimDraft: async () => claimed({ clientId: ACCOUNT, contact: null }) } }),
    'contact missing': () => ({ lease: press(`wa1:c:${DRAFT}`), store: { claimDraft: async () => claimed({ contact: null }) } }),
    'broken draft': () => ({ lease: press(`wa1:c:${DRAFT}`), store: { claimDraft: async () => claimed({ payload: {} }) } }),
    'slot taken': () => ({ lease: press(`wa1:c:${DRAFT}`), deps: { bookGuest: async () => NextResponse.json({ error: 'booking_slot_unavailable' }, { status: 409 }) } }),
    'booking refused': () => ({ lease: press(`wa1:c:${DRAFT}`), deps: { bookGuest: async () => NextResponse.json({ error: 'validation' }, { status: 400 }) } }),
    'booking unavailable': () => ({ lease: press(`wa1:c:${DRAFT}`), deps: { bookGuest: async () => NextResponse.json({ error: 'service_unavailable' }, { status: 503 }) } }),
    ...Object.fromEntries((['not_found', 'cancelled', 'expired', 'busy', 'confirmed', 'disabled'] as const).map((state) => [
        `draft ${state}`, () => ({ lease: press(`wa1:c:${DRAFT}`), store: { claimDraft: async () => ({ outcome: state, bookingId: BOOKING, bizId: BIZ, clientId: null, summary: {} }) } }),
    ])),
    ...Object.fromEntries((['not_found', 'cancelled', 'expired', 'busy', 'confirmed'] as const).map((state) => [
        `cancel ${state}`, () => ({ lease: press(`wa1:x:${DRAFT}`), store: { cancelDraft: async () => state } }),
    ])),
};

describe.each(LOCALES)('golden WhatsApp answers, %s', (locale) => {
    test.each(Object.keys(SCENES))('%s', async (name) => {
        expect(await play(locale, SCENES[name](locale))).toMatchSnapshot();
    });
});

/** Every database call of the store: names and arguments, as the live functions take them (no channel argument). */
test('golden database calls', async () => {
    const calls: unknown[] = [];
    const answers: Record<string, unknown> = {
        whatsapp_assistant_receive: ['m1'], whatsapp_assistant_claim: [], whatsapp_assistant_begin_reply: [{}],
        whatsapp_assistant_choose_salons: { limited: false, salons: [] }, whatsapp_assistant_create_draft: { id: DRAFT, expires_at: 'x' },
        whatsapp_assistant_claim_draft: { outcome: 'busy' }, whatsapp_assistant_reserve_message: { allowed: false, reason: 'quota' },
    };
    const query = (table: string) => {
        const q: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'gt', 'limit', 'maybeSingle', 'delete']) q[method] = (...args: unknown[]) => { calls.push([table, method, ...(method === 'gt' ? args.slice(0, 1) : args)]); return q; };
        q.upsert = (value: Record<string, unknown>, options: unknown) => { calls.push([table, 'upsert', { ...value, updated_at: typeof value.updated_at }, options]); return q; };
        q.then = (resolve: (value: unknown) => unknown) => resolve({ data: null, error: null });
        return q;
    };
    const db = { from: query, rpc: (name: string, args: unknown) => ({ abortSignal: async () => { calls.push([name, args]); return { data: answers[name] ?? null, error: null }; } }) };
    const store = createWhatsAppAssistantStore(db as never);
    const lease = { id: DRAFT, lease_token: 'token' } as InboundLease;
    await store.receive([{ message_id: 'm1' } as never]);
    await store.claim(4);
    await store.beginReply(lease, [{} as WhatsAppPayload]);
    await store.finish(lease, 'retry', 'handler_failed', 60);
    await store.contact(HASH);
    await store.saveContact({ phone_hash: HASH, biz_id: BIZ, locale: 'ru', opted_out_at: null, last_inbound_at: 'x', choosing_until: null });
    await store.history(HASH, BIZ);
    await store.saveHistory(HASH, BIZ, [{ role: 'user', content: 'x' }]);
    await store.dropHistory(HASH);
    await store.salonByCode('abc234');
    await store.salon(BIZ);
    await store.salonAvailable(BIZ);
    await store.chooseSalons({ phoneHash: HASH, clientId: null, excludeBizId: BIZ, query: 'x' });
    await store.reserve(BIZ, HASH);
    await store.createDraft({ bizId: BIZ, phoneHash: HASH, clientId: null, payload: {}, summary: {}, contact: { phone: SENDER, name: 'x', secret: 'y' } });
    await store.claimDraft(DRAFT, HASH);
    await store.finishDraft(DRAFT, HASH, BOOKING);
    await store.cancelDraft(DRAFT, HASH);
    await store.cancelOpenDrafts(HASH, null);
    await store.hasOpenDraft(HASH, BIZ);
    expect(calls).toMatchSnapshot();
});

test('golden deliveries of the worker', async () => {
    const sent: unknown[] = [];
    const finished: unknown[] = [];
    const lease = { id: DRAFT, lease_token: 'token', replies: null } as InboundLease;
    const replies = [{ messaging_product: 'whatsapp', to: '1', type: 'text' }, { messaging_product: 'whatsapp', to: '1', type: 'interactive' }] as WhatsAppPayload[];
    let leases = [lease];
    await runWhatsAppAssistantWorker({
        store: { claim: async () => { const next = leases; leases = []; return next; }, beginReply: async (_lease, value) => value, finish: async (...args: unknown[]) => { finished.push(args.slice(1)); } },
        handle: async () => ({ replies, status: 'done', outcome: 'answered' }),
        send: async (...args) => { sent.push(args); return 'wamid.1'; },
    });
    expect({ sent, finished }).toMatchSnapshot();
});
