import { NextResponse } from 'next/server';

import { serverBookingKy } from '@/app/_components/i18n/dictionaries/serverBooking.ky';
import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import type { LoopOutcome } from '@/lib/assistant/assistantChatService';
import type { ChatDeps } from '@/lib/bookingChat/handler';
import type { BookingChatStore, ChatPayload, Contact, InboundLease } from '@/lib/bookingChat/store';
import { reserveSpeech, speechToText } from '@/lib/speech/speechToText';
import { handleTelegramInbound, toTelegramText } from '@/lib/telegramAssistant/handler';
import { telegramAssistantText, type TelegramTextKey } from '@/lib/telegramAssistant/messages';
import { commandOf } from '@/lib/telegramAssistant/parse';
import { voiceMark } from '@/lib/telegramAssistant/voice';

/*
 * «Запись через Telegram» (docs/assistant/TELEGRAM_ASSISTANT.md): one inbound message → the sendMessage bodies. The shared
 * conversation is covered by whatsappAssistant/*.test.ts; here is what only Telegram has: commands, the number a guest shares
 * after «Записаться», the question after a day of silence, media, the list with addresses, plain text.
 */

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/speech/speechToText', () => ({ ...jest.requireActual('@/lib/speech/speechToText'), reserveSpeech: jest.fn(), speechToText: jest.fn() }));
beforeEach(() => jest.clearAllMocks());

const BIZ = '00000000-0000-4000-8000-00000000b122';
const OTHER = '00000000-0000-4000-8000-00000000b999';
const BRANCH = '00000000-0000-4000-8000-0000000000b1';
const SERVICE = '00000000-0000-4000-8000-0000000000c1';
const STAFF = '00000000-0000-4000-8000-0000000000d1';
const DRAFT = '00000000-0000-4000-8000-0000000000f1';
const BOOKING = '00000000-0000-4000-8000-000000000b01';
const ACCOUNT = '00000000-0000-4000-8000-0000000000e1';
const HASH = 'a'.repeat(64);
const NOW = Date.parse('2026-12-15T06:00:00Z');
const SALON = { biz_id: BIZ, slug: 'test-1', name: 'Тестовый бизнес 1', code: 'abc234' };
const LIST = [
    { biz_id: OTHER, name: 'Айгүл', address: 'ул. Ленина 1' as string | null, past: false },
    { biz_id: BIZ, name: 'Айгүл', address: null, past: true },
];

const page = {
    biz: { id: BIZ, slug: 'test-1', name: 'Тестовый бизнес 1', tz: 'Asia/Bishkek', description: null, address: 'ул. Ленина 1', phones: ['+996 555 123 456'], contact_phone: null, contact_whatsapp: null, website_url: null },
    branches: [{ id: BRANCH, name: 'Центр', address: 'ул. Ленина 1', inherit_business_contacts: true }],
    services: [{ id: SERVICE, name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 60, price_from: 800, price_to: 800, branch_id: BRANCH }],
    staff: [{ id: STAFF, full_name: 'Азамат', branch_id: BRANCH }],
    bookable: true,
};
const payload = { v: 1, kind: 'client', branch_id: BRANCH, staff_id: STAFF, start_at: '2026-12-16T04:00:00Z', end_at: '2026-12-16T05:00:00Z', services: [{ service_id: SERVICE, duration_min: 60 }] };

const lease = (overrides: Partial<InboundLease> = {}): InboundLease => ({
    id: '00000000-0000-4000-8000-000000000101', lease_token: 'token', attempts: 1, phone_hash: HASH, sender: 'tg:9001',
    kind: 'text', message_text: 'Хочу на стрижку завтра', button_id: null, profile_name: 'Айгерим', provider_timestamp: '2026-12-15T05:59:00.000Z', replies: null, ...overrides,
});
const press = (id: string) => lease({ kind: 'button', message_text: null, button_id: id });
const bound: Contact = { phone_hash: HASH, biz_id: BIZ, locale: 'ru', opted_out_at: null, last_inbound_at: '2026-12-15T05:00:00.000Z', choosing_until: null };
const answered: LoopOutcome = {
    stop: 'end_turn', cutOff: false, maxTokens: false, textSent: true, toolRounds: 0, completedCalls: 1,
    usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, costMicroUsd: 1, model: 'claude-opus-5-5',
};
type LoopParams = Parameters<ChatDeps['runLoop']>[0];

function setup(contact: Contact | null = bound, overrides: Partial<ChatDeps> = {}) {
    const store = {
        contact: jest.fn(async () => (contact ? { ...contact } : null)),
        saveContact: jest.fn(async (_contact: Partial<Contact>) => undefined),
        history: jest.fn(async () => []),
        saveHistory: jest.fn(async () => undefined),
        dropHistory: jest.fn(async () => undefined),
        salonByCode: jest.fn(async (code: string) => (code === SALON.code ? SALON : null)),
        salon: jest.fn(async (bizId: string): Promise<typeof SALON | null> => (bizId === BIZ ? SALON : null)),
        salonAvailable: jest.fn(async () => true),
        chooseSalons: jest.fn(async (_query: Record<string, unknown>) => ({ limited: false, salons: LIST })),
        reserve: jest.fn(async () => ({ kind: 'allowed' as const, usageId: 'u' })),
        createDraft: jest.fn(async (_draft: Record<string, unknown>) => ({ id: DRAFT, expires_at: '2026-12-15T06:30:00Z' })),
        claimDraft: jest.fn(async (): Promise<unknown> => ({ outcome: 'contact_required', bizId: BIZ })),
        shareContact: jest.fn(async (..._args: unknown[]): Promise<unknown> => ({ outcome: 'attached', draftId: DRAFT })),
        bookedIds: jest.fn(async () => [] as string[]),
        finishDraft: jest.fn(async () => undefined),
        cancelDraft: jest.fn(async () => 'cancelled'),
        cancelOpenDrafts: jest.fn(async () => 1),
        hasOpenDraft: jest.fn(async () => false),
        openDraft: jest.fn(async (): Promise<{ payload: unknown; summary: unknown } | null> => null),
    };
    const filters: Array<[string, ...unknown[]]> = [];
    const from = (table: string) => {
        const q: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'in', 'gte', 'order', 'limit', 'is']) q[method] = (...args: unknown[]) => { filters.push([method, ...args]); return q; };
        q.then = (resolve: (value: unknown) => unknown) => resolve({ data: table === 'service_staff' ? [{ service_id: SERVICE, staff_id: STAFF }] : [], error: null });
        return q;
    };
    const runLoop = jest.fn(async (params: LoopParams) => {
        params.emit({ event: 'delta', data: { text: '## Цены\nСтрижка стоит **800 сом**.' } } as never);
        return answered;
    });
    const deps: ChatDeps = {
        store: store as unknown as BookingChatStore,
        admin: { from: jest.fn(from) },
        anon: {
            from: jest.fn(from),
            rpc: jest.fn(async () => ({ data: { slots: [{ staff_id: STAFF, branch_id: BRANCH, start_at: '2026-12-16T04:00:00Z', end_at: '2026-12-16T05:00:00Z' }], next_cursor: null }, error: null })),
        } as unknown as ChatDeps['anon'],
        origin: 'https://kelchi.kg',
        readSalonPage: jest.fn(async () => page as never),
        readHours: jest.fn(async () => ({})),
        findOwner: jest.fn(async () => null),
        modelEnabled: () => true,
        model: 'claude-opus-5-5',
        createClient: () => ({}) as never,
        runLoop: runLoop as unknown as ChatDeps['runLoop'],
        settle: jest.fn(async () => true),
        bookSignedIn: jest.fn(async () => ({ bookingId: BOOKING })),
        bookGuest: jest.fn(async () => ({ bookingId: BOOKING })),
        now: () => NOW,
        ...overrides,
    };
    return { deps, store, filters, runLoop, run: (item: InboundLease) => handleTelegramInbound(deps, item) };
}
const t = (key: TelegramTextKey, values?: Record<string, string | number>) => telegramAssistantText('ru', key, values);
const markup = (reply: ChatPayload) => reply.reply_markup as { inline_keyboard?: Array<Array<{ text: string; callback_data: string }>>; keyboard?: unknown; remove_keyboard?: boolean };
const buttons = (reply: ChatPayload) => (markup(reply).inline_keyboard ?? []).map(([item]) => [item.text, item.callback_data]);

describe('messages', () => {
    test('plain text to the chat itself: no parse_mode, no link preview, no markdown marks', async () => {
        const { replies } = await setup().run(lease());
        expect(replies[0]).toEqual({ chat_id: 9001, text: 'Цены\nСтрижка стоит 800 сом.', link_preview_options: { is_disabled: true }, reply_markup: { remove_keyboard: true } });
    });

    test('longer than 4096 is cut on a word, never inside an emoji', () => {
        const long = toTelegramText('слово '.repeat(900));
        expect(long.length).toBeLessThanOrEqual(4096);
        expect(long.endsWith('…')).toBe(true);
        expect(toTelegramText('😀'.repeat(3000))).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    });

    test('the list names every business with its address, the past ones first; a button per row within 64 bytes', async () => {
        const { replies: [reply], outcome } = await setup().run(lease({ message_text: '/book ru' }));
        expect(outcome).toBe('choice_list');
        expect(String(reply.text)).toContain('Вы здесь записывались\n1. Айгүл\n\nДругие заведения\n2. Айгүл • ул. Ленина 1');
        expect(buttons(reply)).toEqual([['1. Айгүл', `kb1:s:${BIZ}`], ['2. Айгүл', `kb1:s:${OTHER}`]]);
        for (const [, data] of buttons(reply)) expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    });

    test('a hostile business name stays text in one row', async () => {
        const { run, store } = setup();
        store.chooseSalons.mockResolvedValue({ limited: false, salons: [{ biz_id: BIZ, name: 'A\n<b>x</b> [y](http://z)', address: null, past: false }] });
        const { replies: [reply] } = await run(lease({ message_text: '/book ru' }));
        expect(reply.parse_mode).toBeUndefined();
        expect(String(reply.text)).toContain('1. A <b>x</b> [y](http://z)');
        expect(buttons(reply)).toHaveLength(1);
    });
});

describe('commands', () => {
    test('the business link greets in the page language, whatever was spoken before', async () => {
        for (const contact of [null, bound]) {
            const { run, store } = setup(contact);
            const { replies: [reply], outcome } = await run(lease({ message_text: '/start kb1_abc234_ky' }));
            expect(outcome).toBe('salon_bound');
            expect(reply.text).toBe(telegramAssistantText('ky', 'welcome', { salon: SALON.name }));
            expect(store.saveContact).toHaveBeenLastCalledWith(expect.objectContaining({ biz_id: BIZ, locale: 'ky' }));
            expect(store.reserve).not.toHaveBeenCalled();
        }
    });

    test('a link of a business that is off: says so, nothing is bound', async () => {
        const { run, store } = setup(null);
        expect((await run(lease({ message_text: '/start kb1_zzzzzz_ru' }))).outcome).toBe('code_unknown');
        expect(store.saveContact).toHaveBeenLastCalledWith(expect.objectContaining({ biz_id: null }));
    });

    test('/start without a business: greeting and the list in the language of the app; with one: the choice again in the language of the conversation', async () => {
        const { replies: [reply] } = await setup(null).run(lease({ message_text: '/start en' }));
        expect(String(reply.text).startsWith(telegramAssistantText('en', 'intro'))).toBe(true);
        expect(buttons(reply)).toHaveLength(2);
        // A known client keeps the language of the conversation, not the one of the phone.
        expect(String((await setup().run(lease({ message_text: '/start en' }))).replies[0].text).startsWith(t('startChoice'))).toBe(true);
    });

    test('/start of a client who has been here: the last business first, nothing changes until a tap, a typed text goes on with it', async () => {
        const { run, store } = setup();
        const { replies: [reply], outcome } = await run(lease({ message_text: '/start ru' }));
        expect(outcome).toBe('choice_start');
        expect(String(reply.text)).toBe(`${t('startChoice')}\n\n${t('choose.last')}\n1. Айгүл\n\n${t('choose.others')}\n2. Айгүл • ул. Ленина 1`);
        expect(buttons(reply)).toEqual([['1. Айгүл', `kb1:s:${BIZ}`], ['2. Айгүл', `kb1:s:${OTHER}`]]);
        expect(store.chooseSalons).toHaveBeenCalledWith(expect.objectContaining({ excludeBizId: null, query: null }));
        expect(store.saveContact).toHaveBeenLastCalledWith(expect.objectContaining({ biz_id: BIZ, choosing_until: null }));
    });

    test.each([
        ['it is the only one', { limited: false, salons: [LIST[1]] }], ['the list is limited', { limited: true, salons: [] }], ['no list could be read', null],
    ])('/start goes straight to the last business when %s', async (_name, found) => {
        const { run, store } = setup();
        store.chooseSalons.mockResolvedValue(found as never);
        const { replies: [reply], outcome } = await run(lease({ message_text: '/start ru' }));
        expect(outcome).toBe('salon_bound');
        expect(reply.text).toBe(t('welcome', { salon: SALON.name }));
    });

    test('nobody takes bookings in Telegram yet', async () => {
        const { run, store } = setup(null);
        store.chooseSalons.mockResolvedValue({ limited: false, salons: [] });
        expect((await run(lease({ message_text: '/start ru' }))).replies[0].text).toBe(t('noBusinesses'));
    });

    test.each(['/stop ru', 'стоп', 'токто', 'stop'])('«%s»: no more answers, drafts and history go', async (message) => {
        const { run, store } = setup();
        const { outcome, replies } = await run(lease({ message_text: message }));
        expect(outcome).toBe('stop');
        expect(replies).toHaveLength(1);
        expect(store.cancelOpenDrafts).toHaveBeenCalledWith(HASH, null);
        expect(store.dropHistory).toHaveBeenCalledWith(HASH);
        expect(store.saveContact).toHaveBeenLastCalledWith(expect.objectContaining({ biz_id: null, opted_out_at: new Date(NOW).toISOString() }));
    });

    test('after STOP: free text and buttons are silent, /start, /book and a link come back, /help answers and changes nothing', async () => {
        const stopped = { ...bound, biz_id: null, opted_out_at: '2026-12-15T04:00:00Z' };
        for (const item of [lease(), press(`kb1:c:${DRAFT}`)]) expect((await setup(stopped).run(item)).replies).toEqual([]);
        for (const command of ['/start ru', '/book ru', '/start kb1_abc234_ru']) {
            const { run, store } = setup(stopped);
            expect((await run(lease({ message_text: command }))).replies).toHaveLength(1);
            expect(store.saveContact).toHaveBeenLastCalledWith(expect.objectContaining({ opted_out_at: null }));
        }
        const help = setup(stopped);
        expect((await help.run(lease({ message_text: '/help ru' }))).replies[0].text).toBe(t('help'));
        expect(help.store.saveContact).not.toHaveBeenCalled();
    });

    test('the stored form is read back; typed text never becomes a command', () => {
        expect(commandOf('/start kb1_abc234_ky')).toEqual({ kind: 'code', code: 'abc234', locale: 'ky' });
        expect(commandOf('/book en')).toEqual({ kind: 'list', locale: 'en' });
        for (const text of ['book', 'старт', '/book сейчас', '/start km1_x', '']) expect(commandOf(text)).toBeNull();
    });
});

describe('a conversation that went quiet', () => {
    const old = { ...bound, last_inbound_at: '2026-12-13T05:00:00.000Z' };

    test('free text a day later: one question with two buttons, no model, no quota, the conversation stays closed', async () => {
        const { run, store, runLoop } = setup(old);
        const { replies: [reply], outcome } = await run(lease({ message_text: 'спасибо' }));
        expect(outcome).toBe('resume');
        expect(buttons(reply)).toEqual([[`Продолжить: ${SALON.name}`, `kb1:s:${BIZ}`], ['Другое место', 'kb1:l:list']]);
        expect(store.reserve).not.toHaveBeenCalled();
        expect(runLoop).not.toHaveBeenCalled();
        expect(store.saveContact).toHaveBeenLastCalledWith(expect.objectContaining({ last_inbound_at: old.last_inbound_at, biz_id: BIZ }));
    });

    test('the buttons: go on with the business, or the list', async () => {
        const on = setup(old);
        expect((await on.run(press(`kb1:s:${BIZ}`))).outcome).toBe('salon_bound');
        expect(on.store.saveContact).toHaveBeenLastCalledWith(expect.objectContaining({ last_inbound_at: '2026-12-15T05:59:00.000Z' }));
        expect((await setup(old).run(press('kb1:l:list'))).outcome).toBe('choice_list');
    });

    test('a first message without a business: the list, never a search or the model', async () => {
        const { run, store } = setup(null);
        const { replies: [reply], outcome } = await run(lease({ message_text: 'Здравствуйте' }));
        expect(outcome).toBe('choice_list');
        expect(String(reply.text).startsWith(t('intro'))).toBe(true);
        expect(store.chooseSalons).toHaveBeenCalledWith(expect.objectContaining({ query: null }));
        expect(store.reserve).not.toHaveBeenCalled();
    });

    test('media in a live conversation: a fixed answer', async () => {
        const { run, runLoop } = setup();
        expect((await run(lease({ kind: 'other', message_text: null }))).replies[0].text).toBe(t('textOnly'));
        expect(runLoop).not.toHaveBeenCalled();
    });
});

describe('booking', () => {
    const claimed = (overrides: Record<string, unknown> = {}) => ({
        outcome: 'claimed', retry: false, bizId: BIZ, clientId: null, payload, summary: {}, contact: { phone: '+996555000111', name: 'Айгерим', secret: 's'.repeat(64) }, ...overrides,
    });

    test('a guest proposal has no number yet; the book and cancel buttons carry the draft', async () => {
        const propose = jest.fn(async (params: LoopParams) => {
            await params.executeTool('propose_booking', { service_ids: [SERVICE], staff_id: STAFF, branch_id: BRANCH, start_at: '2026-12-16T04:00:00Z' });
            params.emit({ event: 'delta', data: { text: 'Проверьте запись.' } } as never);
            return answered;
        });
        const { run, store } = setup(bound, { runLoop: propose as unknown as ChatDeps['runLoop'] });
        const { replies } = await run(lease());
        expect(store.createDraft).toHaveBeenCalledWith(expect.objectContaining({ clientId: null, contact: null, summary: expect.objectContaining({ client: { name: 'Айгерим', new: true } }) }));
        expect(buttons(replies[1])).toEqual([['Записаться', `kb1:c:${DRAFT}`], ['Отмена', `kb1:x:${DRAFT}`], ['Для другого человека', `kb1:o:${DRAFT}`]]);
    });

    test('«Записаться» by a guest asks for the number with the share button and books nothing', async () => {
        const { run, deps } = setup();
        const { replies: [reply], outcome } = await run(press(`kb1:c:${DRAFT}`));
        expect(outcome).toBe('contact_required');
        expect(markup(reply)).toEqual({ keyboard: [[{ text: 'Поделиться номером', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true });
        expect(deps.bookGuest).not.toHaveBeenCalled();
    });

    test('the shared own number completes that booking; no account is looked up by it', async () => {
        const { run, deps, store } = setup();
        store.claimDraft.mockResolvedValue(claimed());
        const { replies: [reply], outcome } = await run(lease({ kind: 'contact', message_text: '+996555000111' }));
        expect(outcome).toBe('booked');
        expect(store.shareContact).toHaveBeenCalledWith(HASH, { phone: '+996555000111', name: 'Айгерим', secret: expect.stringMatching(/^[0-9a-f]{64}$/) }, lease().id);
        expect(deps.bookGuest).toHaveBeenCalledWith({ requestId: DRAFT, guestSecret: 's'.repeat(64) }, expect.objectContaining({ client_phone: '+996555000111', client_name: 'Айгерим' }));
        expect(deps.findOwner).toHaveBeenCalledWith('tg:9001');
        expect(JSON.stringify((deps.findOwner as jest.Mock).mock.calls)).not.toContain('996555000111');
        expect(store.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, BOOKING);
        expect(markup(reply)).toEqual({ remove_keyboard: true });
    });

    test('a foreign, forwarded or empty contact is refused and asked again', async () => {
        const { run, store } = setup();
        const { replies: [reply], outcome } = await run(lease({ kind: 'contact', message_text: null }));
        expect(outcome).toBe('contact_foreign');
        expect(markup(reply).keyboard).toBeDefined();
        expect(store.shareContact).not.toHaveBeenCalled();
    });

    test('a number nobody asked for, or after the draft expired, books nothing', async () => {
        for (const [answer, key] of [['none', 'contact.notNeeded'], ['expired', 'draftExpired']] as const) {
            const { run, deps, store } = setup();
            store.shareContact.mockResolvedValue({ outcome: answer });
            expect((await run(lease({ kind: 'contact', message_text: '+996555000111' }))).replies[0].text).toBe(t(key));
            expect(store.claimDraft).not.toHaveBeenCalled();
            expect(deps.bookGuest).not.toHaveBeenCalled();
        }
    });

    test('the same contact message handled again carries the same id to the database', async () => {
        const { run, store } = setup();
        store.claimDraft.mockResolvedValue({ outcome: 'confirmed', bookingId: BOOKING, bizId: BIZ, clientId: null, summary: {} });
        expect((await run(lease({ kind: 'contact', message_text: '+996555000111', attempts: 2 }))).outcome).toBe('draft_already_confirmed');
        expect(store.shareContact).toHaveBeenCalledWith(HASH, expect.anything(), lease().id);
    });

    test('an account linked before the number is shared, or before the button is pressed again: proposed again, never a guest booking', async () => {
        for (const item of [lease({ kind: 'contact', message_text: '+996555000111' }), press(`kb1:c:${DRAFT}`)]) {
            const { run, deps, store } = setup(bound, { findOwner: jest.fn(async () => ACCOUNT) });
            store.claimDraft.mockResolvedValue(claimed());
            const { replies: [reply], outcome } = await run(item);
            expect([outcome, reply.text]).toEqual(['account_linked', t('contact.linked')]);
            expect(store.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, null);
            expect(store.cancelDraft).toHaveBeenCalledWith(DRAFT, HASH);
            expect(deps.bookGuest).not.toHaveBeenCalled();
        }
    });

    test('a repeat of an attempt that may have booked finishes as it began; a failed account lookup frees the draft', async () => {
        const item = lease({ kind: 'contact', message_text: '+996555000111' });
        const repeat = setup(bound, { findOwner: jest.fn(async () => ACCOUNT) });
        repeat.store.claimDraft.mockResolvedValue(claimed({ retry: true }));
        expect((await repeat.run(item)).outcome).toBe('booked');
        const down = setup(bound, { findOwner: jest.fn(async () => { throw new Error('down'); }) });
        down.store.claimDraft.mockResolvedValue(claimed());
        await expect(down.run(item)).rejects.toThrow('down');
        expect(down.store.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, null);
        expect(down.deps.bookGuest).not.toHaveBeenCalled();
    });

    test('a linked account books as itself; unlinked or another account since the proposal: nothing is booked', async () => {
        const own = setup(bound, { findOwner: jest.fn(async () => ACCOUNT) });
        own.store.claimDraft.mockResolvedValue(claimed({ clientId: ACCOUNT, contact: null }));
        const { replies: [reply], outcome } = await own.run(press(`kb1:c:${DRAFT}`));
        expect(outcome).toBe('booked');
        expect(String(reply.text)).toContain(`https://kelchi.kg/booking/${BOOKING}`);
        expect(own.deps.bookSignedIn).toHaveBeenCalledWith(expect.anything(), { actorId: ACCOUNT, identity: { requestId: DRAFT } }, expect.anything());
        for (const owner of [null, OTHER]) {
            const changed = setup(bound, { findOwner: jest.fn(async () => owner) });
            changed.store.claimDraft.mockResolvedValue(claimed({ clientId: ACCOUNT, contact: null }));
            expect((await changed.run(press(`kb1:c:${DRAFT}`))).outcome).toBe('owner_changed');
            expect(changed.deps.bookSignedIn).not.toHaveBeenCalled();
            expect(changed.store.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, null);
        }
    });

    test('an account without a number is asked to share one; the shared number books its own draft', async () => {
        const { run, deps, store } = setup(bound, { findOwner: jest.fn(async () => ACCOUNT) });
        store.claimDraft.mockResolvedValue({ outcome: 'contact_required', bizId: BIZ, clientId: ACCOUNT });
        const { replies: [asked], outcome } = await run(press(`kb1:c:${DRAFT}`));
        expect([outcome, asked.text]).toEqual(['contact_required', t('contact.askAccount')]);
        expect(markup(asked)).toEqual({ keyboard: [[{ text: 'Поделиться номером', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true });
        expect(store.cancelDraft).not.toHaveBeenCalled();
        store.claimDraft.mockResolvedValue(claimed({ clientId: ACCOUNT }));
        expect((await run(lease({ kind: 'contact', message_text: '+996555000111' }))).outcome).toBe('booked');
        expect(deps.bookSignedIn).toHaveBeenCalledWith(expect.anything(), { actorId: ACCOUNT, identity: { requestId: DRAFT } }, expect.objectContaining({ client_phone: '+996555000111' }));
        expect(deps.bookGuest).not.toHaveBeenCalled();
    });

    test('an account draft pressed from a chat that no longer belongs to the account asks for nothing', async () => {
        const { run, store } = setup(bound, { findOwner: jest.fn(async () => OTHER) });
        store.claimDraft.mockResolvedValue({ outcome: 'contact_required', bizId: BIZ, clientId: ACCOUNT });
        const { replies: [reply], outcome } = await run(press(`kb1:c:${DRAFT}`));
        expect(outcome).toBe('owner_changed');
        expect(markup(reply)?.keyboard).toBeUndefined();
    });

    test('an account linked after a guest proposal: the guest draft goes, the booking is proposed again', async () => {
        const { run, deps, store } = setup(bound, { findOwner: jest.fn(async () => ACCOUNT) });
        expect((await run(press(`kb1:c:${DRAFT}`))).replies[0].text).toBe(t('contact.linked'));
        expect(store.cancelDraft).toHaveBeenCalledWith(DRAFT, HASH);
        expect(deps.bookSignedIn).not.toHaveBeenCalled();
    });

    test('the language of the conversation is saved for the account that books', async () => {
        const rememberLocale = jest.fn(async () => undefined);
        const { run, store } = setup(bound, { findOwner: jest.fn(async () => ACCOUNT), rememberLocale });
        store.claimDraft.mockResolvedValue(claimed({ clientId: ACCOUNT, contact: null }));
        await run(press(`kb1:c:${DRAFT}`));
        expect(rememberLocale).toHaveBeenCalledWith(ACCOUNT, 'ru');
    });

    test('a busy, expired, cancelled or foreign draft and an unknown button book nothing', async () => {
        for (const outcome of ['busy', 'expired', 'cancelled', 'not_found', 'disabled']) {
            const { run, deps, store } = setup();
            store.claimDraft.mockResolvedValue({ outcome });
            expect((await run(press(`kb1:c:${DRAFT}`))).replies).toHaveLength(1);
            expect(deps.bookGuest).not.toHaveBeenCalled();
        }
        expect((await setup().run(press('kb1:z:unknown'))).outcome).toBe('stale_button');
    });

    test('an unclear booking answer keeps the draft claimed; a taken time releases it', async () => {
        const item = lease({ kind: 'contact', message_text: '+996555000111' });
        const unclear = setup(bound, { bookGuest: jest.fn(async () => NextResponse.json({ error: 'service_unavailable' }, { status: 503 })) });
        unclear.store.claimDraft.mockResolvedValue(claimed());
        expect((await unclear.run(item)).outcome).toBe('booking_unavailable');
        expect(unclear.store.finishDraft).not.toHaveBeenCalled();
        const taken = setup(bound, { bookGuest: jest.fn(async () => NextResponse.json({ error: 'booking_slot_unavailable' }, { status: 409 })) });
        taken.store.claimDraft.mockResolvedValue(claimed());
        expect((await taken.run(item)).outcome).toBe('slot_taken');
        expect(taken.store.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, null);
    });

    test('a limit is told in its own words, in the language of the conversation; the page, which would refuse too, is not offered', async () => {
        const message = serverBookingRu['server.booking.clientBusinessLimit'];
        for (const [locale, words] of [['ru', message], ['ky', serverBookingKy['server.booking.clientBusinessLimit']]] as const) {
            const { run, store } = setup({ ...bound, locale }, {
                findOwner: jest.fn(async () => ACCOUNT),
                bookSignedIn: jest.fn(async () => NextResponse.json({ ok: false, error: 'client_business_limit', message }, { status: 409 })),
            });
            store.claimDraft.mockResolvedValue(claimed({ clientId: ACCOUNT, contact: null }));
            const { replies: [reply], outcome } = await run(press(`kb1:c:${DRAFT}`));
            expect([outcome, reply.text]).toEqual(['booking_limit', words]);
            expect(store.finishDraft).toHaveBeenCalledWith(DRAFT, HASH, null);
        }
        // Another refusal: the page may still help.
        const other = setup(bound, {
            findOwner: jest.fn(async () => ACCOUNT),
            bookSignedIn: jest.fn(async () => NextResponse.json({ ok: false, error: 'client_phone_required', message: serverBookingRu['server.booking.clientPhoneRequired'] }, { status: 400 })),
        });
        other.store.claimDraft.mockResolvedValue(claimed({ clientId: ACCOUNT, contact: null }));
        expect(String((await other.run(press(`kb1:c:${DRAFT}`))).replies[0].text)).toContain('https://kelchi.kg/b/test-1');
    });

    test.each(['да', 'ок', 'отмена', 'cancel', 'ооба', 'подтвердить'])('«%s» confirms nothing and cancels no booking', async (word) => {
        const { run, deps, store } = setup();
        await run(lease({ message_text: word }));
        expect(store.claimDraft).not.toHaveBeenCalled();
        expect(deps.bookGuest).not.toHaveBeenCalled();
        expect(deps.bookSignedIn).not.toHaveBeenCalled();
        expect(store.cancelDraft).not.toHaveBeenCalled();
    });

    test('«my bookings» of a guest: only those booked from this chat', async () => {
        const read = (name: string) => jest.fn(async (params: LoopParams) => {
            await params.executeTool(name, {});
            params.emit({ event: 'delta', data: { text: 'Записей нет.' } } as never);
            return answered;
        }) as unknown as ChatDeps['runLoop'];
        const none = setup(bound, { runLoop: read('my_bookings') });
        await none.run(lease({ message_text: 'Мои записи?' }));
        expect(none.store.bookedIds).toHaveBeenCalledWith(HASH, BIZ);
        expect(none.filters.some(([method]) => method === 'gte')).toBe(false);
        const some = setup(bound, { runLoop: read('my_bookings') });
        some.store.bookedIds.mockResolvedValue([BOOKING]);
        await some.run(lease({ message_text: 'Мои записи?' }));
        expect(some.filters).toEqual(expect.arrayContaining([['eq', 'biz_id', BIZ], ['in', 'id', [BOOKING]], ['is', 'client_id', null]]));
    });
});

describe('booking by buttons', () => {
    const STAFF2 = '00000000-0000-4000-8000-0000000000d2';
    const S = '0000000000c1';
    const M = '0000000000d1';
    const slot = (start: string, staff = STAFF) => ({ staff_id: staff, branch_id: BRANCH, start_at: start, end_at: new Date(Date.parse(start) + 3_600_000).toISOString() });

    /** The catalogue says who performs what; `free` are the slots of every day, returned by their local day. */
    function guided({ free = [slot('2026-12-16T04:00:00Z'), slot('2026-12-16T05:30:00Z')], twoMasters = false, salonPage = page as unknown, overrides = {} as Partial<ChatDeps> } = {}) {
        const links = [{ service_id: SERVICE, staff_id: STAFF }, ...(twoMasters ? [{ service_id: SERVICE, staff_id: STAFF2 }] : [])];
        const shown = twoMasters ? { ...page, staff: [...page.staff, { id: STAFF2, full_name: 'Бакыт', branch_id: BRANCH }] } : salonPage;
        // «Любой мастер» gets every start once with its master, a chosen master gets their own.
        const rpc = jest.fn(async (name: string, args: { p_day: string; p_staff_id?: string }) => {
            const rows = free.filter((item) => item.start_at.startsWith(args.p_day) && (!args.p_staff_id || item.staff_id === args.p_staff_id));
            return { data: name === 'get_free_slots_any_master_v1' ? rows : { slots: rows, next_cursor: null }, error: null };
        });
        const tables: Record<string, unknown[]> = { service_staff: links, services: page.services.map((item) => ({ ...item, is_active: true })), staff: page.staff };
        const from = (table: string) => {
            const q: Record<string, unknown> = {};
            for (const method of ['select', 'eq', 'in']) q[method] = () => q;
            q.then = (resolve: (value: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null });
            return q;
        };
        return { rpc, ...setup(bound, { anon: { from: jest.fn(from), rpc } as unknown as ChatDeps['anon'], readSalonPage: jest.fn(async () => shown as never), ...overrides }) };
    }
    const all = (reply: ChatPayload) => (markup(reply).inline_keyboard ?? []).flat().map((item) => item.callback_data);

    test('a business, once chosen, and /book show the services of the business and a way to another one', async () => {
        for (const item of [press(`kb1:s:${BIZ}`), lease({ message_text: '/start kb1_abc234_ru' })]) {
            const { replies: [reply] } = await guided().run(item);
            expect(reply.text).toBe(t('welcome', { salon: SALON.name }));
            expect(buttons(reply)).toEqual([['Стрижка • 800 сом', `kb1:v:${S}`], ['Другое место', 'kb1:l:list']]);
        }
        const only = guided();
        only.store.chooseSalons.mockResolvedValue({ limited: false, salons: [] });
        const { replies: [reply] } = await only.run(lease({ message_text: '/book ru' }));
        expect(String(reply.text)).toContain(t('choose.none'));
        expect(all(reply)).toEqual([`kb1:v:${S}`]);
    });

    test('service → day → time → the card, without the model or the quota', async () => {
        const { run, store, runLoop } = guided();
        const days = (await run(press(`kb1:v:${S}`))).replies[0];
        expect(String(days.text)).toContain('Стрижка • 60 мин • 800 сом\nМастер: Азамат');
        expect(all(days)[0]).toBe(`kb1:d:${S}-${M}-20261216`);
        const times = (await run(press(all(days)[0]))).replies[0];
        expect((markup(times).inline_keyboard ?? [])[0]).toEqual([
            { text: '10:00', callback_data: `kb1:t:${S}-${M}-20261216-1000` }, { text: '11:30', callback_data: `kb1:t:${S}-${M}-20261216-1130` },
        ]);
        const { replies: [card], outcome } = await run(press(all(times)[0]));
        expect(outcome).toBe('guided_draft');
        expect(all(card)).toEqual([`kb1:c:${DRAFT}`, `kb1:x:${DRAFT}`, `kb1:o:${DRAFT}`]);
        expect(store.cancelOpenDrafts).toHaveBeenCalledWith(HASH, BIZ);
        expect(store.createDraft).toHaveBeenCalledWith(expect.objectContaining({ bizId: BIZ, payload: expect.objectContaining({ staff_id: STAFF, branch_id: BRANCH }) }));
        expect(store.createDraft).not.toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ any_staff: true }) }));
        expect(store.saveHistory).toHaveBeenCalledTimes(1);
        expect(store.reserve).not.toHaveBeenCalled();
        expect(runLoop).not.toHaveBeenCalled();
    });

    test('several masters: a choice with «any»; «any» books a master who is free at that time', async () => {
        const { run, store, rpc } = guided({ twoMasters: true, free: [slot('2026-12-16T04:00:00Z', STAFF2)] });
        const masters = (await run(press(`kb1:v:${S}`))).replies[0];
        expect(buttons(masters).map(([title]) => title)).toEqual(['Любой мастер', 'Азамат', 'Бакыт', 'Другая услуга']);
        expect((await run(press(`kb1:m:${S}-${M}-0`))).outcome).toBe('guided_no_time');
        rpc.mockClear();
        await run(press(`kb1:t:${S}-any-20261216-1000`));
        // The database names the least busy master, when the draft is made and when it is checked. Nobody was chosen: another may take the client.
        expect(store.createDraft).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ staff_id: STAFF2, any_staff: true }) }));
        expect(rpc.mock.calls.map(([name, args]) => [name, args.p_staff_id])).toEqual([['get_free_slots_any_master_v1', undefined], ['get_free_slots_any_master_v1', undefined]]);
    });

    test('a time taken meanwhile, or too soon, is not proposed: the other times of the day are', async () => {
        const { run, store } = guided({ free: [slot('2026-12-15T06:10:00Z'), slot('2026-12-16T05:30:00Z')] });
        const { replies: [reply], outcome } = await run(press(`kb1:t:${S}-${M}-20261216-1000`));
        expect(outcome).toBe('guided_time_taken');
        expect(String(reply.text)).toContain(t('menu.taken'));
        expect(all(reply)[0]).toBe(`kb1:t:${S}-${M}-20261216-1130`);
        expect((await run(press(`kb1:t:${S}-${M}-20261215-1210`))).outcome).toBe('guided_day_full');
        expect(store.createDraft).not.toHaveBeenCalled();
    });

    test('a day of quarter hours shows half hours only; a quarter from an older button still books', async () => {
        const free = Array.from({ length: 33 }, (_, i) => slot(new Date(Date.parse('2026-12-16T03:00:00Z') + i * 900_000).toISOString()));
        const { run } = guided({ free });
        const rows = (markup((await run(press(`kb1:d:${S}-${M}-20261216`))).replies[0]).inline_keyboard ?? []).flat().map((item) => item.text);
        expect(rows).toHaveLength(18);
        expect(rows.slice(0, 3)).toEqual(['09:00', '09:30', '10:00']);
        expect((await run(press(`kb1:t:${S}-${M}-20261216-0915`))).outcome).toBe('guided_draft');
    });

    test('a business with nothing to book says so instead of «choose a service»; a failed read does not say it', async () => {
        for (const salonPage of [{ ...page, branches: [] }, { ...page, services: [] }, { ...page, bookable: false }]) {
            const { replies: [reply] } = await guided({ salonPage }).run(press(`kb1:s:${BIZ}`));
            expect(reply.text).toBe(t('menu.empty', { salon: SALON.name }));
            expect(all(reply)).toEqual(['kb1:l:list']);
        }
        const readSalonPage = jest.fn(async () => { throw new Error('timeout'); });
        const { replies: [reply] } = await guided({ overrides: { readSalonPage } as never }).run(press(`kb1:s:${BIZ}`));
        expect(reply.text).toBe(t('welcome', { salon: SALON.name }));
    });

    test('free time that could not be read is never called «no free time»', async () => {
        const broken = { from: guided().deps.anon.from, rpc: jest.fn(async () => ({ data: null, error: { code: '57014' } })) } as unknown as ChatDeps['anon'];
        const { run } = guided({ overrides: { anon: broken } });
        for (const data of [`kb1:v:${S}`, `kb1:d:${S}-${M}-20261216`, `kb1:t:${S}-${M}-20261216-1000`]) {
            expect((await run(press(data))).replies[0].text).toBe(t('menu.failed'));
        }
    });

    test('several branches are asked first; a button of another business or a broken one offers the services again', async () => {
        const branch2 = '00000000-0000-4000-8000-0000000000b2';
        const service2 = { ...page.services[0], id: '00000000-0000-4000-8000-0000000000c2', branch_id: branch2 };
        const master2 = { id: STAFF2, full_name: 'Бакыт', branch_id: branch2 };
        const two = { ...page, branches: [...page.branches, { ...page.branches[0], id: branch2, name: 'Юг' }], services: [...page.services, service2], staff: [...page.staff, master2] };
        const from = () => {
            const q: Record<string, unknown> = {};
            for (const method of ['select', 'eq', 'in']) q[method] = () => q;
            q.then = (resolve: (value: unknown) => unknown) => resolve({ data: [{ service_id: SERVICE, staff_id: STAFF }, { service_id: service2.id, staff_id: STAFF2 }], error: null });
            return q;
        };
        const { run } = guided({ salonPage: two, overrides: { anon: { from: jest.fn(from), rpc: jest.fn() } as unknown as ChatDeps['anon'] } });
        expect(buttons((await run(press('kb1:a:menu'))).replies[0]).map(([title]) => title)).toEqual(['Центр', 'Юг', 'Другое место']);
        expect(all((await run(press('kb1:n:0000000000b2-0'))).replies[0])[0]).toBe('kb1:v:0000000000c2');
        for (const data of ['kb1:v:ffffffffffff', `kb1:m:${S}-ffffffffffff-0`, `kb1:m:${S}-${M}-999`, `kb1:d:${S}-${M}-20261399`, `kb1:t:${S}-${M}-20261216`, 'kb1:t:x']) {
            const { outcome, replies } = await run(press(data));
            expect(outcome).toBe('stale_button');
            expect(all(replies[0]).length).toBeGreaterThan(1);
        }
    });

    test('a long catalogue goes by pages, the price stays in a long name, every button fits Telegram and the database', async () => {
        const services = Array.from({ length: 11 }, (_, i) => ({ ...page.services[0], id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, name_ru: 'Очень длинное название услуги салона красоты', price_to: 12000 }));
        const from = () => {
            const q: Record<string, unknown> = {};
            for (const method of ['select', 'eq', 'in']) q[method] = () => q;
            q.then = (resolve: (value: unknown) => unknown) => resolve({ data: services.map(({ id }) => ({ service_id: id, staff_id: STAFF })), error: null });
            return q;
        };
        const { run } = guided({ salonPage: { ...page, services }, overrides: { anon: { from: jest.fn(from), rpc: jest.fn() } as unknown as ChatDeps['anon'] } });
        const first = (await run(press('kb1:a:menu'))).replies[0];
        expect(buttons(first)).toHaveLength(10);
        expect(buttons(first)[0][0]).toMatch(/… • 800–12000 сом$/);
        expect(buttons(first)[0][0].length).toBeLessThanOrEqual(40);
        expect(buttons((await run(press(all(first)[8]))).replies[0])).toHaveLength(4);
        for (const data of [...all(first), `kb1:t:${S}-${M}-20261216-1000`]) expect(data).toMatch(/^kb1:[a-z]:[0-9a-z-]{1,40}$/);
    });

    test('times the assistant has read become buttons under its answer', async () => {
        const runLoop = jest.fn(async (params: LoopParams) => {
            await params.executeTool('find_free_slots', { service_ids: [SERVICE], branch_id: BRANCH, staff_id: STAFF, date_from: '2026-12-16', date_to: '2026-12-16' });
            params.emit({ event: 'delta', data: { text: 'Есть время в среду.' } } as never);
            return answered;
        }) as unknown as ChatDeps['runLoop'];
        const { replies: [reply] } = await guided({ overrides: { runLoop } }).run(lease());
        expect(reply.text).toBe('Есть время в среду.');
        expect(all(reply)).toEqual([`kb1:t:${S}-${M}-20261216-1000`, `kb1:t:${S}-${M}-20261216-1130`, 'kb1:a:menu']);
    });
});

describe('texts', () => {
    const keys: TelegramTextKey[] = ['welcome', 'intro', 'help', 'noBusinesses', 'resume', 'textOnly', 'contact.ask', 'contact.askAccount', 'contact.foreign', 'contact.notNeeded', 'contact.linked', 'startChoice', 'choose.last',
        'otherSalon', 'choose.body', 'choose.stayHint', 'choose.found', 'choose.notFound', 'choose.none', 'choose.stay', 'choose.left', 'choose.limited', 'choose.unavailable', 'codeUnknown',
        'stopped', 'started', 'unavailable', 'busy', 'salonBusy', 'monthLimit', 'dayLimit', 'draft.title', 'draft.hint', 'booked', 'manageLink', 'manageCall', 'manageSalon', 'alreadyBooked',
        'draftCancelled', 'draftExpired', 'slotTaken', 'bookingFailed', 'bookingRetry', 'staleButton', 'off', 'tryAgain',
        'menu.branch', 'menu.empty', 'menu.service', 'menu.master', 'menu.day', 'menu.noTime', 'menu.taken', 'menu.failed', 'button.steps'];
    test.each(['ru', 'ky', 'en'] as const)('%s: no text names WhatsApp, has markup or asks to type a word that could touch a booking', (locale) => {
        for (const key of keys) {
            const text = telegramAssistantText(locale, key, { salon: 'X', link: 'L', when: 'W', phone: 'P' });
            expect(text).not.toMatch(/WhatsApp|\*\*|<[a-z]|\{[a-zA-Z]+\}/);
            expect(text).not.toMatch(/(?:напишите|отправьте|жазыңыз|type|write|send)[^.\n]{0,20}«(?:да|отмена|cancel|yes|ооба)»/i);
        }
    });
});

describe('the client\'s own bookings (docs/BOOKING_CANCELLATION.md, «Кнопки под напоминанием»)', () => {
    const rows = [[{ title: 'Отменить запись', data: `kb2:c:${BOOKING.replace(/-/g, '')}` }]];
    const withBookings = (found: unknown = { body: 'Ваша запись', rows }, account: string | null = ACCOUNT) => {
        const changeable = jest.fn(async () => found as never);
        return { changeable, ...setup(bound, { changeable, findOwner: jest.fn(async () => account) }) };
    };

    test('«отмена» shows them without the model', async () => {
        const { run, runLoop, changeable } = withBookings();
        const result = await run(lease({ message_text: 'Отмена' }));
        expect(changeable).toHaveBeenCalledWith({ accountId: ACCOUNT }, null, 'ru');
        expect(result.outcome).toBe('my_bookings');
        expect(result.replies[0]).toMatchObject({ text: 'Ваша запись', reply_markup: { inline_keyboard: [[{ callback_data: rows[0][0].data }]] } });
        expect(runLoop).not.toHaveBeenCalled();
    });

    test('an open proposal is what «отмена» cancels', async () => {
        const { run, store, changeable } = withBookings();
        store.hasOpenDraft.mockResolvedValue(true);
        expect((await run(lease({ message_text: 'Отмена' }))).outcome).toBe('drafts_cancelled');
        expect(changeable).not.toHaveBeenCalled();
    });

    test('nothing booked: the conversation goes on; a guest has the bookings of this chat', async () => {
        expect((await withBookings(null).run(lease({ message_text: 'Отмена' }))).outcome).toBe('answered');
        const guest = withBookings(undefined, null);
        expect((await guest.run(lease({ message_text: 'Отмена' }))).outcome).toBe('my_bookings');
        expect(guest.changeable).toHaveBeenCalledWith({ guestHash: HASH }, null, 'ru');
    });
});

describe('for another person', () => {
    const ask = t('other.ask');
    const asked = [{ role: 'user', content: 'x' }, { role: 'assistant', content: ask }];
    const summary = { start_at: payload.start_at, end_at: payload.end_at, services: [{ name: 'Стрижка', duration_min: 60 }], staff: 'Азамат', branch: 'Центр' };

    test('the button asks for the name, the name makes the proposal again', async () => {
        const { run, store, runLoop } = setup();
        store.openDraft.mockResolvedValue({ payload, summary });
        const { replies: [question], outcome } = await run(press(`kb1:o:${DRAFT}`));
        expect([question.text, outcome]).toEqual([ask, 'visitor_asked']);
        expect(store.saveHistory).toHaveBeenLastCalledWith(HASH, BIZ, expect.arrayContaining([{ role: 'assistant', content: ask }]));
        store.history.mockResolvedValue(asked as never);
        const named = await run(lease({ message_text: 'Айгүл' }));
        expect(named.outcome).toBe('visitor_draft');
        expect(store.cancelOpenDrafts).toHaveBeenCalledWith(HASH, BIZ);
        expect(store.createDraft).toHaveBeenCalledWith(expect.objectContaining({ payload: { ...payload, visitor_name: 'Айгүл' }, summary: expect.objectContaining({ visitor_name: 'Айгүл' }) }));
        expect(named.replies[0].text).toContain('Айгүл');
        expect(buttons(named.replies[0]).map(([, data]) => data)).toEqual([`kb1:c:${DRAFT}`, `kb1:x:${DRAFT}`]);
        expect(runLoop).not.toHaveBeenCalled();
    });

    test('anything but a name after the question, and a name without it, go to the model', async () => {
        for (const [history, text] of [[asked, 'а можно завтра на час позже?'], [asked, 'да'], [[], 'Айгүл']] as const) {
            const { run, store } = setup();
            store.openDraft.mockResolvedValue({ payload, summary });
            store.history.mockResolvedValue(history as never);
            expect((await run(lease({ message_text: text }))).outcome).toBe('answered');
            expect(store.cancelOpenDrafts).not.toHaveBeenCalled();
        }
    });

    test('an old proposal is not proposed again', async () => {
        expect((await setup().run(press(`kb1:o:${DRAFT}`))).outcome).toBe('draft_expired');
    });
});

describe('a person of the business', () => {
    const staffDeps = (open: boolean, over: Partial<NonNullable<ChatDeps['staff']>> = {}) => ({
        enabled: jest.fn(async () => true), isOpen: jest.fn(async () => open), start: jest.fn(async () => 'ok' as const),
        send: jest.fn(async () => 'ok' as const), close: jest.fn(async () => undefined), ...over,
    });
    const withStaff = (open: boolean, account: string | null = ACCOUNT, over = {}) => {
        const staff = staffDeps(open, over);
        return { staff, ...setup(bound, { staff, findOwner: jest.fn(async () => account) }) };
    };

    test.each(['Позовите сотрудника', 'позвать человека', 'Оператор', 'call a person', 'кызматкерди чакыруу'])('«%s» calls one, without the model', async (text) => {
        const { run, staff, runLoop } = withStaff(false);
        const result = await run(lease({ message_text: text }));
        expect(result.outcome).toBe('staff_called');
        expect(staff.start).toHaveBeenCalledWith(BIZ, ACCOUNT, text, []);
        expect(buttons(result.replies[0]).map(([, data]) => data)).toEqual(['kb1:b:bot']);
        expect(runLoop).not.toHaveBeenCalled();
    });

    test('the person reads pressed buttons in words, not the notes of the model', async () => {
        const { run, staff, store } = withStaff(false);
        store.history.mockResolvedValue([
            { role: 'user', content: '[Стрижка, 2026-12-21 10:00]' }, { role: 'user', content: '[the proposed booking is for another person]' },
        ] as never);
        await run(lease({ message_text: 'позвать человека' }));
        expect(staff.start).toHaveBeenCalledWith(BIZ, ACCOUNT, 'позвать человека', [
            { role: 'user', content: 'Стрижка, 2026-12-21 10:00' }, { role: 'user', content: 'Для другого человека' },
        ]);
    });

    test('while a person answers every text goes to them and the bot is silent', async () => {
        const { run, staff, runLoop } = withStaff(true);
        expect(await run(lease({ message_text: 'Отмена' }))).toMatchObject({ outcome: 'staff_sent', replies: [] });
        expect(staff.send).toHaveBeenCalledWith(BIZ, ACCOUNT, 'Отмена');
        expect(runLoop).not.toHaveBeenCalled();
        const back = await run(press('kb1:b:bot'));
        expect(back.outcome).toBe('staff_left');
        expect(staff.close).toHaveBeenCalledWith(BIZ, ACCOUNT);
    });

    test('the conversation ended in between: the bot answers; a full one says so', async () => {
        expect((await withStaff(true, ACCOUNT, { send: jest.fn(async () => 'closed') }).run(lease())).outcome).toBe('answered');
        expect((await withStaff(true, ACCOUNT, { send: jest.fn(async () => 'limit') }).run(lease())).replies[0].text).toBe(t('staff.limit'));
    });

    test('a guest and a business that does not answer get the phone', async () => {
        const guest = withStaff(false, null);
        const { replies: [reply], outcome } = await guest.run(press('kb1:p:call'));
        expect(outcome).toBe('staff_guest');
        expect(reply.text).toContain('+996 555 123 456');
        expect(guest.staff.start).not.toHaveBeenCalled();
        const off = withStaff(false, ACCOUNT, { enabled: jest.fn(async () => false) });
        expect((await off.run(press('kb1:p:call'))).outcome).toBe('staff_off');
        expect((await off.run(lease({ message_text: '/start kb1_abc234_ru' }))).replies.flatMap(buttons).map(([, data]) => data)).not.toContain('kb1:p:call');
    });

    test('the menu offers it where the business answers', async () => {
        const { run } = withStaff(false);
        const all = (await run(lease({ message_text: '/start kb1_abc234_ru' }))).replies.flatMap((reply) => (markup(reply).inline_keyboard ?? []).flat());
        expect(all.map((item) => item.callback_data)).toContain('kb1:p:call');
    });
});

describe('a voice message', () => {
    const KEY = process.env.ELEVENLABS_API_KEY;
    const voiceLease = (seconds = 5) => lease({ message_text: `\u0001voice:${seconds}:AwACAgIAAxkBAAIB` });
    beforeEach(() => { process.env.ELEVENLABS_API_KEY = 'test'; jest.mocked(reserveSpeech).mockResolvedValue(true); });
    afterAll(() => { if (KEY === undefined) delete process.env.ELEVENLABS_API_KEY; else process.env.ELEVENLABS_API_KEY = KEY; });
    const audio = () => {
        global.fetch = jest.fn(async (url: string) => (String(url).endsWith('/getFile')
            ? { ok: true, json: async () => ({ result: { file_path: 'voice/1.oga', file_size: 10 } }) }
            : { ok: true, arrayBuffer: async () => new ArrayBuffer(10) })) as unknown as typeof fetch;
    };

    test('is answered as the words in it, which stand first', async () => {
        audio();
        jest.mocked(speechToText).mockResolvedValue('Хочу на стрижку завтра');
        const { run, runLoop } = setup();
        const { replies, outcome } = await run(voiceLease());
        expect(outcome).toBe('answered');
        expect(replies[0].text).toMatch(/^Вы сказали: «Хочу на стрижку завтра»/);
        expect(JSON.stringify(runLoop.mock.calls[0][0].messages)).toContain('Хочу на стрижку завтра');
        expect(reserveSpeech).toHaveBeenCalledWith(HASH);
    });

    test('too long, over the day\'s limit, silent or not recognised: said so, the model is not asked', async () => {
        audio();
        const { run, runLoop } = setup();
        expect((await run(voiceLease(61))).replies[0].text).toBe(t('voice.tooLong'));
        expect(reserveSpeech).not.toHaveBeenCalled();
        jest.mocked(speechToText).mockResolvedValueOnce('');
        expect((await run(voiceLease())).replies[0].text).toBe(t('voice.notHeard'));
        jest.mocked(speechToText).mockResolvedValueOnce(null);
        expect((await run(voiceLease())).replies[0].text).toBe(t('voice.failed'));
        jest.mocked(reserveSpeech).mockResolvedValue(false);
        expect((await run(voiceLease())).replies[0].text).toBe(t('voice.limit'));
        expect(runLoop).not.toHaveBeenCalled();
    });

    test('the mark is made only by the bot, and only with the key', () => {
        expect(voiceMark({ file_id: 'AwACAgIAAxkBAAIB', duration: 4.2 })).toBe('\u0001voice:5:AwACAgIAAxkBAAIB');
        expect(voiceMark({ file_id: 'a b', duration: 1 })).toBeNull();
        delete process.env.ELEVENLABS_API_KEY;
        expect(voiceMark({ file_id: 'AwACAgIAAxkBAAIB', duration: 4 })).toBeNull();
    });
});
