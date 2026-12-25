import { serverWhatsAppAssistantEn } from '@/app/_components/i18n/dictionaries/serverWhatsAppAssistant.en';
import { serverWhatsAppAssistantKy } from '@/app/_components/i18n/dictionaries/serverWhatsAppAssistant.ky';
import { serverWhatsAppAssistantRu } from '@/app/_components/i18n/dictionaries/serverWhatsAppAssistant.ru';
import { handleInbound, salonListPayload, type HandlerDeps } from '@/lib/whatsappAssistant/handler';
import { parseAssistantInbound } from '@/lib/whatsappAssistant/parse';
import type { Contact, InboundLease, SalonChoice, WhatsAppAssistantStore } from '@/lib/whatsappAssistant/store';
import { createWhatsAppAssistantStore } from '@/lib/whatsappAssistant/store';
import { isCancelText, isSwitchSalonText } from '@/lib/whatsappAssistant/text';
import { parseInboxCommand } from '@/lib/whatsappInbox/parse';

/*
 * «Запись через WhatsApp», «другой салон»: the list, the search by name and the tap. The SQL side (who is listed, the
 * order, the hourly limit, the webhook routes) is in scripts/test-whatsapp-assistant-isolated.cjs.
 */

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const HASH = 'a'.repeat(64);
const NOW = Date.parse('2026-12-15T06:00:00Z');
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const ACCOUNT = '00000000-0000-4000-8000-0000000000e1';
const NAMES: Record<string, string> = { [A]: 'Айгүл', [B]: 'Beauty Box' };
const OPEN = new Date(NOW + 10 * 60_000).toISOString();

type Row = { id: string; title: string; description?: string };
type List = { type: string; body: { text: string }; action: { button: string; sections: Array<{ title: string; rows: Row[] }> } };

function setup(contact: Partial<Contact> = {}, options: { salons?: SalonChoice[]; limited?: boolean; old?: boolean } = {}) {
    let state: Contact = { phone_hash: HASH, biz_id: A, locale: 'ru', opted_out_at: null, last_inbound_at: '2026-12-15T05:00:00.000Z', choosing_until: null, ...contact };
    const salons = options.salons ?? [{ biz_id: B, name: NAMES[B], address: 'ул. Ленина 1', past: false }];
    const store = {
        contact: jest.fn(async () => ({ ...state })),
        saveContact: jest.fn(async (next: Contact) => { state = { ...state, ...next }; }),
        dropHistory: jest.fn(async () => undefined),
        salonByCode: jest.fn(async (code: string) => (code === 'abc234' ? { biz_id: B, slug: 'b', name: NAMES[B], code } : null)),
        salon: jest.fn(async (id: string) => (NAMES[id] ? { biz_id: id, slug: 's', name: NAMES[id], code: 'abc234' } : null)),
        salonAvailable: jest.fn(async () => true),
        chooseSalons: jest.fn(async () => (options.old ? null : { limited: options.limited ?? false, salons: options.limited ? [] : salons })),
        cancelOpenDrafts: jest.fn(async () => 1),
        hasOpenDraft: jest.fn(async () => true),
        claimDraft: jest.fn(async () => ({ outcome: 'expired' })),
        reserve: jest.fn(async () => ({ kind: 'refused', reason: 'quota' })),
    };
    const runLoop = jest.fn();
    const book = jest.fn();
    const findOwner = jest.fn(async (): Promise<string | null> => null);
    const deps = {
        store: store as unknown as WhatsAppAssistantStore, origin: 'https://kezek.vercel.app', findOwner,
        modelEnabled: () => false, runLoop, bookSignedIn: book, bookGuest: book, now: () => NOW,
    } as unknown as HandlerDeps;
    const send = (patch: Partial<InboundLease>) => handleInbound(deps, {
        id: A, lease_token: 't', attempts: 1, phone_hash: HASH, sender: '+996555000111', kind: 'text', message_text: null, button_id: null,
        profile_name: null, provider_timestamp: new Date(NOW).toISOString(), replies: null, ...patch,
    });
    return {
        store, findOwner, runLoop, book, state: () => state,
        text: (message_text: string, at?: string) => send({ message_text, ...(at ? { provider_timestamp: at } : {}) }),
        tap: (button_id: string) => send({ kind: 'button', button_id }),
    };
}
type Result = Awaited<ReturnType<typeof handleInbound>>;
const list = (result: Result) => result.replies[0].interactive as List;
const said = (result: Result) => (result.replies[0].text as { body: string }).body;

describe('the list of other salons', () => {
    test.each([['Другой салон', 'Выбрать заведение', 'ru'], ['башка салон', 'Тизмени ачуу', 'ky'], ['Another salon', 'Choose a business', 'en']] as const)(
        '%s: a list in the language of the message; the present salon and its proposals stay', async (word, button, locale) => {
            const chat = setup();
            const result = await chat.text(word);
            expect(result.outcome).toBe('choice_list');
            expect(list(result)).toMatchObject({ type: 'list', action: { button, sections: [{ rows: [{ id: `wa1:s:${B}`, title: 'Beauty Box', description: 'ул. Ленина 1' }] }] } });
            expect(chat.state()).toMatchObject({ biz_id: A, locale, choosing_until: new Date(NOW + 15 * 60_000).toISOString() });
            expect(chat.store.cancelOpenDrafts).not.toHaveBeenCalled();
            expect(chat.store.chooseSalons).toHaveBeenCalledWith({ phoneHash: HASH, clientId: null, excludeBizId: A, query: null });
            expect(chat.store.reserve).not.toHaveBeenCalled();
            expect(chat.runLoop).not.toHaveBeenCalled();
        });

    test('past salons only through the one account proven to own the number; a failed lookup is the general list', async () => {
        const chat = setup({}, { salons: [{ biz_id: B, name: 'Б', address: null, past: true }, { biz_id: A, name: 'А', address: null, past: false }] });
        chat.findOwner.mockResolvedValueOnce(ACCOUNT);
        const result = await chat.text('другой салон');
        expect(chat.store.chooseSalons).toHaveBeenLastCalledWith(expect.objectContaining({ clientId: ACCOUNT }));
        expect(list(result).action.sections.map((s) => [s.title, s.rows.length])).toEqual([['Вы здесь записывались', 1], ['Другие заведения', 1]]);
        chat.findOwner.mockRejectedValueOnce(new Error('db'));
        await chat.text('другой салон');
        expect(chat.store.chooseSalons).toHaveBeenLastCalledWith(expect.objectContaining({ clientId: null }));
    });

    test('no other salon: says so, stays, nothing is being chosen; too many lists: says so', async () => {
        const none = setup({}, { salons: [] });
        const result = await none.text('другой салон');
        expect(result.outcome).toBe('choice_none');
        expect(said(result)).toContain('Айгүл');
        expect(none.state()).toMatchObject({ biz_id: A, choosing_until: null });
        const limited = setup({}, { limited: true });
        expect((await limited.text('другой салон')).outcome).toBe('choice_limited');
        expect(limited.state()).toMatchObject({ biz_id: A, choosing_until: null });
    });

    test('Meta limits: 10 rows in all, titles 24, descriptions 72, unique ids, a long name whole in the description, no broken emoji', () => {
        const many = Array.from({ length: 14 }, (_, i) => ({
            biz_id: `00000000-0000-4000-8000-0000000000${String(i + 10)}`, past: i < 3,
            name: i === 0 ? 'Студия красоты и здоровья «Айгерим»' : i === 1 ? `${'ы'.repeat(22)}💇💇` : `Салон\n ${i}`,
            address: i % 2 ? 'ул. Курманжан Датка, 1 '.repeat(6) : null,
        }));
        for (const locale of ['ru', 'ky', 'en'] as const) {
            const payload = salonListPayload('+996555000111', 'x'.repeat(3000), many, locale).interactive as List;
            const rows = payload.action.sections.flatMap((s) => s.rows);
            expect(rows).toHaveLength(10);
            expect(new Set(rows.map((r) => r.id)).size).toBe(10);
            expect(payload.body.text.length).toBeLessThanOrEqual(1024);
            expect(payload.action.button.length).toBeLessThanOrEqual(20);
            for (const section of payload.action.sections) expect(section.title.length).toBeLessThanOrEqual(24);
            for (const row of rows) {
                expect(row.title.length).toBeGreaterThan(0);
                expect(row.title.length).toBeLessThanOrEqual(24);
                expect(row.title).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|\n/);
                expect(row.description).not.toBe('');
                expect((row.description ?? '').length).toBeLessThanOrEqual(72);
                expect(row.id).toMatch(/^wa1:[a-z]:[0-9a-z-]{1,40}$/);
            }
            expect(rows[0].description).toContain('Студия красоты и здоровья «Айгерим»');
        }
        // The texts fit without being cut.
        for (const d of [serverWhatsAppAssistantRu, serverWhatsAppAssistantKy, serverWhatsAppAssistantEn]) {
            expect(d['server.whatsAppAssistant.choose.button'].length).toBeLessThanOrEqual(20);
            expect(d['server.whatsAppAssistant.choose.past'].length).toBeLessThanOrEqual(24);
            expect(d['server.whatsAppAssistant.choose.others'].length).toBeLessThanOrEqual(24);
        }
    });
});

test('salons with one long name differ by the address; a short name leaves the description to the address', () => {
    const name = 'Студия красоты и здоровья «Айгерим» на Курманжан Датка';
    const rows = (salonListPayload('+996555000111', 'x', [
        { biz_id: A, name, address: 'г. Ош, ул. Ленина, 1', past: false }, { biz_id: B, name, address: 'г. Ош, ул. Ленина, 2', past: false },
    ], 'ru').interactive as List).action.sections[0].rows;
    expect(rows[0].description).not.toBe(rows[1].description);
    expect(rows.every((row) => row.description!.length <= 72)).toBe(true);
    expect(rows[1].description).toMatch(/^Студия красоты.* • г\. Ош, ул\. Ленина, 2$/);
});

describe('no text tells the client to type a word the inbox takes as a command', () => {
    test.each([['ru', serverWhatsAppAssistantRu], ['ky', serverWhatsAppAssistantKy], ['en', serverWhatsAppAssistantEn]] as const)('%s', (_locale, d) => {
        const word = [...d['server.whatsAppAssistant.choose.stayHint'].matchAll(/[«“]([^»”{]+)[»”]/g)].map((m) => m[1]);
        expect(word).toHaveLength(1);
        expect(isCancelText(word[0])).toBe(true);
        for (const [key, value] of Object.entries(d)) {
            for (const [, quoted] of value.matchAll(/[«“]([^»”]+)[»”]/g)) expect([key, parseInboxCommand(quoted).command]).toEqual([key, 'booking_info']);
        }
    });
});

describe('the words the texts offer for another business open the list', () => {
    test.each([
        ['ru', serverWhatsAppAssistantRu, 'другое заведение'], ['ky', serverWhatsAppAssistantKy, 'башка жер'], ['en', serverWhatsAppAssistantEn, 'another business'],
    ] as const)('%s', (_locale, d, phrase) => {
        expect(isSwitchSalonText(phrase)).toBe(true);
        for (const key of ['welcome', 'choose.notFound', 'choose.unavailable'] as const) {
            expect(d[`server.whatsAppAssistant.${key}`]).toMatch(new RegExp(`[«“]${phrase}[»”]`));
        }
    });

    test('it is a command in the conversation, as «другой салон» is', async () => {
        const chat = setup();
        const result = await chat.text('Другое заведение');
        expect(result.outcome).toBe('choice_list');
        expect(list(result).action.button).toBe('Выбрать заведение');
    });
});

describe('the tap', () => {
    test('binds, greets, cancels the proposals of the old salon only now, ends the choice', async () => {
        const chat = setup({ choosing_until: OPEN });
        const result = await chat.tap(`wa1:s:${B}`);
        expect(result.outcome).toBe('salon_bound');
        expect(said(result)).toContain('Beauty Box');
        expect(chat.store.cancelOpenDrafts).toHaveBeenCalledWith(HASH, A);
        expect(chat.state()).toMatchObject({ biz_id: B, choosing_until: null });
    });

    test('an old list: works days later while the salon is available; a salon turned off changes nothing', async () => {
        const later = setup({ choosing_until: '2026-12-10T00:00:00Z' });
        expect((await later.tap(`wa1:s:${B}`)).outcome).toBe('salon_bound');
        const off = setup({ choosing_until: OPEN });
        off.store.salonAvailable.mockResolvedValue(false);
        const result = await off.tap(`wa1:s:${B}`);
        expect(result.outcome).toBe('choice_unavailable');
        expect(off.store.cancelOpenDrafts).not.toHaveBeenCalled();
        expect(off.state()).toMatchObject({ biz_id: A, choosing_until: OPEN });
    });

    test('a tap delivered after a newer message changes nothing; a retry of the tap itself still works', async () => {
        const late = setup({ last_inbound_at: new Date(NOW + 1000).toISOString() });
        expect(await late.tap(`wa1:s:${B}`)).toMatchObject({ replies: [], status: 'ignored', outcome: 'stale_tap' });
        expect(late.state().biz_id).toBe(A);
        const retry = setup();
        await retry.tap(`wa1:s:${B}`);
        expect(Date.parse(retry.state().last_inbound_at)).toBe(NOW);
        expect((await retry.tap(`wa1:s:${B}`)).outcome).toBe('salon_bound');
        expect(retry.store.cancelOpenDrafts).toHaveBeenCalledTimes(1);
    });

    test('the present salon tapped keeps its proposals; after STOP a tap is not answered', async () => {
        const same = setup({ choosing_until: OPEN });
        expect((await same.tap(`wa1:s:${A}`)).outcome).toBe('salon_bound');
        expect(same.store.cancelOpenDrafts).not.toHaveBeenCalled();
        const stopped = setup({ biz_id: null, opted_out_at: '2026-12-15T05:00:00Z' });
        expect(await stopped.tap(`wa1:s:${B}`)).toMatchObject({ replies: [], outcome: 'opted_out' });
        expect(stopped.state().biz_id).toBeNull();
    });

    test('«Записаться» of the present salon pressed while choosing: the proposal is handled, the choice ends', async () => {
        const chat = setup({ choosing_until: OPEN });
        expect((await chat.tap(`wa1:c:${B}`)).outcome).toBe('draft_expired');
        expect(chat.state()).toMatchObject({ biz_id: A, choosing_until: null });
    });
});

describe('a name typed while choosing', () => {
    test('one match is a row to tap, never a binding; the conversation language stays; the time is not extended', async () => {
        const chat = setup({ choosing_until: OPEN });
        const result = await chat.text('Beauty');
        expect(result.outcome).toBe('choice_found');
        expect(list(result).action.sections[0].rows).toHaveLength(1);
        expect(list(result).action.button).toBe('Выбрать заведение');
        expect(list(result).body.text).toContain('Чтобы остаться в «Айгүл», напишите «нет».');
        expect(chat.store.chooseSalons).toHaveBeenCalledWith({ phoneHash: HASH, clientId: null, excludeBizId: null, query: 'Beauty' });
        expect(chat.state()).toMatchObject({ biz_id: A, locale: 'ru', choosing_until: OPEN });
        expect(chat.store.reserve).not.toHaveBeenCalled();
    });

    test('no match: a short answer, still choosing, no model; the limit ends the choice', async () => {
        const none = setup({ choosing_until: OPEN }, { salons: [] });
        const miss = await none.text('Незнакомый');
        expect(miss.outcome).toBe('choice_not_found');
        expect(said(miss)).toContain('Чтобы остаться в «Айгүл», напишите «нет».');
        expect(none.state().choosing_until).toBe(OPEN);
        const limited = setup({ choosing_until: OPEN }, { limited: true });
        const refusal = await limited.text('Beauty');
        expect(refusal.outcome).toBe('choice_limited');
        expect(said(refusal)).toContain('Остаёмся в «Айгүл»');
        expect(limited.state()).toMatchObject({ biz_id: A, choosing_until: null });
        expect(none.store.reserve).not.toHaveBeenCalled();
    });

    test('a question ends the choice and goes to the chat of the present salon; without a salon it is searched', async () => {
        const chat = setup({ choosing_until: OPEN });
        expect((await chat.text('How much is a haircut?')).outcome).toBe('model_disabled');
        expect(chat.store.chooseSalons).not.toHaveBeenCalled();
        expect(chat.state()).toMatchObject({ biz_id: A, locale: 'en', choosing_until: null });
        const unbound = setup({ biz_id: null, choosing_until: OPEN });
        expect((await unbound.text('Beauty Box?')).outcome).toBe('choice_found');
    });

    test.each(['отмена', 'Отменить запись', 'нет', 'cancel', 'no', 'жок', 'Отмена!', 'нет?', 'отмена )'])('%s leaves the choice only: no booking, no proposal is cancelled', async (word) => {
        const chat = setup({ choosing_until: OPEN });
        const result = await chat.text(word);
        expect(result.outcome).toBe('choice_left');
        expect(said(result)).toContain('Айгүл');
        expect(chat.state()).toMatchObject({ biz_id: A, choosing_until: null });
        expect(chat.store.cancelOpenDrafts).not.toHaveBeenCalled();
        expect(chat.store.chooseSalons).not.toHaveBeenCalled();
    });

    test.each(['да', 'ок', 'подтвердить', 'ооба', 'Да!', 'ок.', 'да?', 'да)'])('%s confirms nothing and is not searched', async (word) => {
        const chat = setup({ choosing_until: OPEN });
        expect((await chat.text(word)).outcome).toBe('choice_prompt');
        expect(chat.store.chooseSalons).not.toHaveBeenCalled();
        expect(chat.store.claimDraft).not.toHaveBeenCalled();
        expect(chat.book).not.toHaveBeenCalled();
    });

    test('expired or never opened: the text goes to the salon chat, nothing is searched; sent in time but handled late is a name', async () => {
        for (const until of [new Date(NOW - 1000).toISOString(), null, undefined]) {
            const chat = setup({ choosing_until: until });
            expect((await chat.text('Beauty')).outcome).toBe('model_disabled');
            expect(chat.store.chooseSalons).not.toHaveBeenCalled();
        }
        const late = setup({ choosing_until: new Date(NOW - 1000).toISOString() });
        expect((await late.text('Beauty', new Date(NOW - 5000).toISOString())).outcome).toBe('choice_found');
    });

    test('STOP, a salon code and START end the choice; «другой салон» opens it anew', async () => {
        const stop = setup({ choosing_until: OPEN });
        expect((await stop.text('стоп')).outcome).toBe('stop');
        expect(stop.state()).toMatchObject({ biz_id: null, choosing_until: null });
        const code = setup({ choosing_until: OPEN });
        expect((await code.text('Запись #k-abc234')).outcome).toBe('salon_bound');
        expect(code.state()).toMatchObject({ biz_id: B, choosing_until: null });
        const start = setup({ choosing_until: OPEN });
        await start.text('старт');
        expect(start.state()).toMatchObject({ biz_id: A, choosing_until: null });
        const again = setup({ choosing_until: OPEN });
        expect((await again.text('другой салон')).outcome).toBe('choice_list');
        expect(again.state().choosing_until).toBe(new Date(NOW + 15 * 60_000).toISOString());
    });
});

describe('a database without 20261231140000', () => {
    test('«другой салон» answers as before and never writes the missing column', async () => {
        const chat = setup({ choosing_until: undefined }, { old: true });
        expect((await chat.text('другой салон')).outcome).toBe('switch_salon');
        expect(chat.state().biz_id).toBeNull();
        for (const [saved] of chat.store.saveContact.mock.calls) expect(saved.choosing_until).toBeUndefined();
    });

    test('the store: a missing function is null, other failures throw; an unknown column is left out of the upsert', async () => {
        const answer: { data: unknown; error: { code: string } | null } = { data: null, error: { code: 'PGRST202' } };
        const upsert = jest.fn(async (_row: Record<string, unknown>) => ({ error: null }));
        const read = { data: { phone_hash: HASH, biz_id: A, locale: 'ky', opted_out_at: null, last_inbound_at: 'x' } as Record<string, unknown>, error: null };
        const q: Record<string, unknown> = { maybeSingle: async () => read, upsert };
        q.select = () => q;
        q.eq = () => q;
        const store = createWhatsAppAssistantStore({ from: () => q, rpc: () => ({ abortSignal: async () => answer }) } as never);
        const ask = () => store.chooseSalons({ phoneHash: HASH, clientId: null, excludeBizId: null, query: null });
        await expect(ask()).resolves.toBeNull();
        answer.error = { code: '57014' };
        await expect(ask()).rejects.toMatchObject({ code: 'WHATSAPP_ASSISTANT_DATABASE_FAILED' });
        Object.assign(answer, { error: null, data: { limited: false, salons: [{ biz_id: B, name: 'B', address: '', past: true }, { biz_id: 'bad', name: 'x' }, { biz_id: A, name: ' \u200B ' }] } });
        await expect(ask()).resolves.toEqual({ limited: false, salons: [{ biz_id: B, name: 'B', address: null, past: true }] });
        await store.saveContact((await store.contact(HASH))!);
        expect(upsert.mock.calls[0][0]).not.toHaveProperty('choosing_until');
        read.data.choosing_until = null;
        await store.saveContact((await store.contact(HASH))!);
        expect(upsert.mock.calls[1][0]).toHaveProperty('choosing_until', null);
    });
});

test('the webhook: our list row is a button of ours; a foreign row is not sent; numbered commands stay commands', () => {
    const before = process.env.WHATSAPP_ASSISTANT_HASH_SECRET;
    process.env.WHATSAPP_ASSISTANT_HASH_SECRET = 'test-hash-secret-not-real-0123456789';
    const message = (id: string, rest: Record<string, unknown>) => ({ id, from: '996555000111', timestamp: '1765778400', ...rest });
    const row = (id: string) => ({ type: 'interactive', interactive: { type: 'list_reply', list_reply: { id, title: 'Beauty Box', description: 'x' } } });
    const parsed = parseAssistantInbound({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '1' }, messages: [
        message('1', row(`wa1:s:${B}`)), message('2', row('other')), message('3', { type: 'text', text: { body: 'отмена 1' } }),
        message('4', { type: 'text', text: { body: 'мои записи' } }), message('5', { type: 'text', text: { body: 'помощь' } }),
    ] } }] }] }, '1');
    if (before === undefined) delete process.env.WHATSAPP_ASSISTANT_HASH_SECRET;
    else process.env.WHATSAPP_ASSISTANT_HASH_SECRET = before;
    expect(parsed.map((m) => [m.message_id, m.kind, m.route, m.button_id])).toEqual([
        ['1', 'button', 'button', `wa1:s:${B}`], ['3', 'text', 'command', null], ['4', 'text', 'command', null], ['5', 'text', 'command', null],
    ]);
});
