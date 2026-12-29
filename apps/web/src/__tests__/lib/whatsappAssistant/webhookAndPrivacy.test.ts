jest.mock('@/lib/notifications/outboxStore', () => ({ createOutboxAdminClient: jest.fn() }));
jest.mock('@/lib/whatsappInbox/store', () => ({ createWhatsAppInboxStore: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/cronExecutionTracking', () => ({ trackCronExecution: jest.fn((_name: string, action: () => Promise<Response>) => action()) }));
jest.mock('@/lib/whatsappAssistant/service', () => ({ runWhatsAppAssistantOnce: jest.fn() }));

import { GET as cronGET } from '@/app/api/cron/whatsapp-assistant/route';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { logError } from '@/lib/log';
import { createOutboxAdminClient } from '@/lib/notifications/outboxStore';
import { processWhatsAppWebhookBody } from '@/lib/whatsAppWebhookService';
import { whatsAppPhoneHash } from '@/lib/whatsappAssistant/config';
import { assistantSendersOf, forgetAssistantSenders, forgetWhatsAppAssistantForUser, whatsAppAssistantRetention } from '@/lib/whatsappAssistant/privacy';
import { runWhatsAppAssistantOnce } from '@/lib/whatsappAssistant/service';
import { createWhatsAppInboxStore } from '@/lib/whatsappInbox/store';

/*
 * «Запись через WhatsApp» at the edges: the webhook hands the assistant its messages first and the old inbox the rest
 * (kill switch: the database takes none), the cron backstop, and the privacy forget/sweep.
 */

const ENV = { ...process.env };
const READY = {
    WHATSAPP_ASSISTANT_ENABLED: 'true', WHATSAPP_ACCESS_TOKEN: 'test-token-not-real', WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    WHATSAPP_ASSISTANT_NUMBER: '996555000111', WHATSAPP_APP_SECRET: 'test-secret-not-real', WHATSAPP_VERIFY_TOKEN: 'test-verify-not-real',
    ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'test-key-not-real', CRON_SECRET: 'unit-test-cron',
    WHATSAPP_ASSISTANT_HASH_SECRET: 'test-hash-secret-not-real-0123456789',
};
const inboxReceive = jest.fn(async () => undefined);
const rpc = jest.fn();

beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...ENV, ...READY };
    rpc.mockImplementation(() => ({ abortSignal: async () => ({ data: [], error: null }) }));
    jest.mocked(createOutboxAdminClient).mockReturnValue({ rpc } as never);
    jest.mocked(createWhatsAppInboxStore).mockReturnValue({ receive: inboxReceive } as never);
});
afterAll(() => { process.env = ENV; });

const body = (messages: Array<Record<string, unknown>>) => ({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: { metadata: { phone_number_id: '1234567890' }, messages } }] }],
});
const text = (id: string, value: string) => ({ id, from: '996555000111', timestamp: '1765778400', type: 'text', text: { body: value } });
const sentToAssistant = () => (rpc.mock.calls.find(([name]) => name === 'whatsapp_assistant_receive')?.[1] as { p_messages: Array<Record<string, unknown>> }).p_messages;

describe('processWhatsAppWebhookBody', () => {
    test('the assistant takes what the database gives it; the old inbox gets only the rest', async () => {
        rpc.mockImplementation((name: string) => ({
            abortSignal: async () => (name === 'whatsapp_assistant_receive' ? { data: ['wamid.1'], error: null } : { data: null, error: null }),
        }));
        const result = await processWhatsAppWebhookBody(body([text('wamid.1', 'Хочу на стрижку'), text('wamid.2', 'подтвердить 1')]));
        expect(result).toEqual({ assistantTaken: 1 });
        const sent = sentToAssistant();
        expect(sent.map((m) => [m.message_id, m.route])).toEqual([['wamid.1', 'ask'], ['wamid.2', 'command']]);
        // The number never travels in clear as the key: only the HMAC (the sender is kept for the reply until the end).
        expect(sent[0].phone_hash).toBe(whatsAppPhoneHash('+996555000111'));
        expect(inboxReceive).toHaveBeenCalledWith('1234567890', [expect.objectContaining({ message_id: 'wamid.2' })]);
    });

    test('routes: a salon code may start a conversation; free text and START only continue one; commands and media never', async () => {
        await processWhatsAppWebhookBody(body([
            text('wamid.c', 'Запись в «Тестовый бизнес 1» #k-abc234'), text('wamid.f', 'Спасибо!'), text('wamid.s', 'старт'),
            text('wamid.x', 'отмена 2'), text('wamid.y', 'да'), { id: 'wamid.m', from: '996555000111', timestamp: '1765778400', type: 'image', image: { id: 'm1' } },
            { id: 'wamid.b', from: '996555000111', timestamp: '1765778400', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'wa1:c:00000000-0000-4000-8000-000000000001', title: 'Записаться' } } },
        ]));
        expect(sentToAssistant().map((m) => [m.message_id, m.route, m.code])).toEqual([
            ['wamid.c', 'code', 'abc234'], ['wamid.f', 'conversation', null], ['wamid.s', 'start', null], ['wamid.x', 'command', null], ['wamid.y', 'reply', null],
            ['wamid.b', 'button', null],
        ]);
        // The database took none of them (no live conversation): every message, the image too, goes to the inbox as before.
        expect((inboxReceive.mock.calls[0] as unknown[])[1]).toHaveLength(7);
    });

    test('a database without the migration: nothing is taken, logged once, the inbox gets everything', async () => {
        rpc.mockImplementation(() => ({ abortSignal: async () => ({ data: null, error: { code: 'PGRST202', message: 'function not found' } }) }));
        expect(await processWhatsAppWebhookBody(body([text('wamid.1', 'Привет #k-abc234')]))).toEqual({ assistantTaken: 0 });
        expect(await processWhatsAppWebhookBody(body([text('wamid.2', 'Привет')]))).toEqual({ assistantTaken: 0 });
        expect(inboxReceive).toHaveBeenCalledTimes(2);
        expect(jest.mocked(logError).mock.calls.filter(([scope]) => scope === 'WhatsAppAssistant')).toHaveLength(1);
        rpc.mockImplementation(() => ({ abortSignal: async () => ({ data: null, error: { code: '42P01', message: 'relation missing' } }) }));
        expect(await processWhatsAppWebhookBody(body([text('wamid.3', 'Привет')]))).toEqual({ assistantTaken: 0 });
    });

    test('kill switch / not deployed: the assistant is not asked (or takes none) and everything goes to the inbox as before', async () => {
        const taken = await processWhatsAppWebhookBody(body([text('wamid.1', 'Хочу на стрижку #k-abc234')]));
        expect(taken).toEqual({ assistantTaken: 0 });
        expect(inboxReceive).toHaveBeenCalledWith('1234567890', [expect.objectContaining({ message_id: 'wamid.1' })]);

        jest.clearAllMocks();
        jest.mocked(createWhatsAppInboxStore).mockReturnValue({ receive: inboxReceive } as never);
        delete process.env.WHATSAPP_ASSISTANT_ENABLED;
        await processWhatsAppWebhookBody(body([text('wamid.1', 'Хочу на стрижку')]));
        expect(rpc).not.toHaveBeenCalledWith('whatsapp_assistant_receive', expect.anything());
        expect(inboxReceive).toHaveBeenCalledTimes(1);
    });

    test('a database failure of the assistant is a 503 for Meta (it redelivers), nothing goes to the inbox', async () => {
        rpc.mockImplementation(() => ({ abortSignal: async () => ({ data: null, error: { message: 'connection reset' } }) }));
        await expect(processWhatsAppWebhookBody(body([text('wamid.1', 'Привет')]))).rejects.toMatchObject({ code: 'WHATSAPP_ASSISTANT_DATABASE_FAILED' });
        expect(inboxReceive).not.toHaveBeenCalled();
    });
});

describe('cron /api/cron/whatsapp-assistant', () => {
    const request = (secret = 'unit-test-cron') => new Request('https://example.invalid/api/cron/whatsapp-assistant', { headers: { authorization: `Bearer ${secret}` } });

    test('needs the cron secret; off until deployed; a provider failure is a normal run, an error is 503; tracked', async () => {
        expect((await cronGET(request('wrong'))).status).toBe(401);
        delete process.env.WHATSAPP_ASSISTANT_ENABLED;
        expect(await (await cronGET(request())).json()).toEqual({ ok: true, enabled: false });
        expect(runWhatsAppAssistantOnce).not.toHaveBeenCalled();

        process.env.WHATSAPP_ASSISTANT_ENABLED = 'true';
        jest.mocked(runWhatsAppAssistantOnce).mockResolvedValue({ claimed: 2, replied: 1, ignored: 0, deferred: 0, failed: 1, errors: 0 });
        expect((await cronGET(request())).status).toBe(200);
        jest.mocked(runWhatsAppAssistantOnce).mockResolvedValue({ claimed: 2, replied: 1, ignored: 0, deferred: 0, failed: 0, errors: 1 });
        expect((await cronGET(request())).status).toBe(503);
        expect(trackCronExecution).toHaveBeenCalledWith('whatsapp-assistant', expect.any(Function));
        jest.mocked(runWhatsAppAssistantOnce).mockResolvedValue({ claimed: 1, replied: 1, ignored: 0, deferred: 0, failed: 0, errors: 0 });
        expect(await (await cronGET(request())).json()).toMatchObject({ ok: true, enabled: true, replied: 1 });
        // The database has no assistant migration yet: nothing to run, not a 503 every 2 minutes.
        jest.mocked(runWhatsAppAssistantOnce).mockResolvedValue(null);
        const missing = await cronGET(request());
        expect(missing.status).toBe(200);
        expect(await missing.json()).toEqual({ ok: true, enabled: false });
    });
});

describe('privacy', () => {
    const USER = '00000000-0000-4000-8000-0000000000e1';
    function admin(profile: Record<string, unknown> | null, authPhone: string | null, rpcAnswer: { data?: unknown; error?: unknown } = { data: 3, error: null }) {
        const pending = [{ user_id: USER }];
        const authConfirmed = authPhone !== null && !authPhone.startsWith('unconfirmed:');
        if (authPhone?.startsWith('unconfirmed:')) authPhone = authPhone.slice('unconfirmed:'.length);
        const from = jest.fn((table: string) => {
            const q: Record<string, unknown> = {};
            for (const method of ['select', 'eq', 'limit']) q[method] = () => q;
            q.maybeSingle = async () => ({ data: profile, error: null });
            q.then = (resolve: (value: unknown) => unknown) => resolve({ data: table === 'account_deletion_requests' ? pending : [], error: null });
            return q;
        });
        return {
            from,
            rpc: jest.fn(async () => ({ data: null, error: null, ...rpcAnswer })),
            auth: { admin: { getUserById: jest.fn(async () => ({ data: { user: { phone: authPhone, phone_confirmed_at: authConfirmed ? '2026-12-01T00:00:00Z' : null } } })) } },
        };
    }

    test('an account deletion forgets only the numbers the account proved (verified WhatsApp, confirmed auth phone), as hashes', async () => {
        const db = admin({ phone: '+996 555 000 111', whatsapp_phone: '+996700111222', whatsapp_verified: true }, '996777333444');
        expect(await forgetWhatsAppAssistantForUser(db as never, USER)).toBe(3);
        const hashes = (db.rpc.mock.calls[0] as unknown[])[1] as { p_phone_hashes: string[] };
        expect(db.rpc).toHaveBeenCalledWith('whatsapp_assistant_forget', expect.anything());
        // The plain profile phone is a claim anyone can type: it never deletes someone else's conversations.
        expect(new Set(hashes.p_phone_hashes)).toEqual(new Set(['+996700111222', '+996777333444'].map((p) => whatsAppPhoneHash(p))));
        expect(JSON.stringify(hashes)).not.toMatch(/996555000111|996700111222|996777333444/);

        const unverified = admin({ phone: '+996555000111', whatsapp_phone: '+996700111222', whatsapp_verified: false }, 'unconfirmed:996777333444');
        expect(await forgetWhatsAppAssistantForUser(unverified as never, USER)).toBe(0);
        expect(unverified.rpc).not.toHaveBeenCalled();
    });

    test('no numbers or no secret: nothing to forget; a database without the assistant is fine', async () => {
        expect(await forgetWhatsAppAssistantForUser(admin(null, null) as never, USER)).toBe(0);
        const missing = admin({ whatsapp_phone: '+996555000111', whatsapp_verified: true }, null, { data: null, error: { code: 'PGRST202', message: 'not found' } });
        expect(await forgetWhatsAppAssistantForUser(missing as never, USER)).toBe(0);
        delete process.env.WHATSAPP_ASSISTANT_HASH_SECRET;
        const noSecret = admin({ whatsapp_phone: '+996555000111', whatsapp_verified: true }, null);
        expect(await forgetWhatsAppAssistantForUser(noSecret as never, USER)).toBe(0);
        expect(noSecret.rpc).not.toHaveBeenCalled();
    });

    test('a connection that breaks never stops a deletion: nobody found, nothing forgotten', async () => {
        const db = admin({ whatsapp_phone: '+996555000111', whatsapp_verified: true }, null);
        expect(await assistantSendersOf(db as never, USER)).toEqual([whatsAppPhoneHash('+996555000111')]);
        db.rpc.mockRejectedValueOnce(new Error('socket closed'));
        expect(await forgetAssistantSenders(db as never, ['sender'])).toBe(0);
        db.from.mockImplementation(() => { throw new Error('socket closed'); });
        expect(await assistantSendersOf(db as never, USER)).toEqual([]);
    });

    test('the retention step sweeps by age and repeats the forget for pending deletions', async () => {
        const db = admin({ whatsapp_phone: '+996555000111', whatsapp_verified: true }, null, { data: 5, error: null });
        expect(await whatsAppAssistantRetention(db as never)).toEqual({ data: 10, error: null });
        expect(db.rpc).toHaveBeenCalledWith('whatsapp_assistant_sweep', { p_limit: 500 });
        const missing = admin(null, null, { data: null, error: { code: '42883', message: 'missing' } });
        expect(await whatsAppAssistantRetention(missing as never)).toEqual({ data: 0, error: null });
        const failing = admin(null, null, { data: null, error: { code: 'XX000', message: 'boom' } });
        expect(await whatsAppAssistantRetention(failing as never)).toMatchObject({ data: null, error: { message: 'boom' } });
    });
});
