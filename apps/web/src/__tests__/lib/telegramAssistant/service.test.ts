import { GET as cronGET } from '@/app/api/cron/whatsapp-assistant/route';
import { runBookingChatWorker } from '@/lib/bookingChat/worker';
import { evaluateCronHealth } from '@/lib/cronExecutionHealth';
import { ProviderDeliveryError } from '@/lib/notifications/outboxTypes';
import { telegramAssistantDeployment, telegramBotUsername, telegramIdOf, telegramSenderHash } from '@/lib/telegramAssistant/config';
import { findAccountByTelegram, runTelegramAssistantOnce } from '@/lib/telegramAssistant/service';
import { readTelegramBusinessUrl, readTelegramSettings, resetTelegramSwitchCache, setTelegramEnabled } from '@/lib/telegramAssistant/settings';
import { whatsAppPhoneHash } from '@/lib/whatsappAssistant/config';
import { forgetTelegramAssistantChat, forgetWhatsAppAssistantForUser } from '@/lib/whatsappAssistant/privacy';
import { runWhatsAppAssistantOnce } from '@/lib/whatsappAssistant/service';

/* «Запись через Telegram»: the switches, the account lookup, sending, the shared cron, the settings calls and privacy. */

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/cronExecutionTracking', () => ({ trackCronExecution: (_id: string, run: () => unknown) => run() }));
jest.mock('@/lib/whatsappAssistant/service', () => ({ runWhatsAppAssistantOnce: jest.fn(), createHandlerDeps: jest.fn(() => ({})) }));
jest.mock('@/lib/telegramAssistant/service', () => ({
    ...(jest.requireActual('@/lib/telegramAssistant/service') as Record<string, unknown>), runTelegramAssistantOnce: jest.fn(),
}));

const USER = '00000000-0000-4000-8000-0000000000e1';
const BIZ = '00000000-0000-4000-8000-00000000b122';
const env = { ...process.env };
beforeEach(() => {
    jest.clearAllMocks();
    resetTelegramSwitchCache();
    Object.assign(process.env, {
        TELEGRAM_ASSISTANT_ENABLED: 'true', TELEGRAM_BOT_TOKEN: '42:unit-test', TELEGRAM_WEBHOOK_SECRET: 'unit-test', NEXT_PUBLIC_TELEGRAM_BOT_USERNAME: '@unit_test_bot',
        WHATSAPP_ASSISTANT_HASH_SECRET: 'unit-test-hash-secret-0123456789abcdef', ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'unit-test', CRON_SECRET: 'unit-test-cron',
        WHATSAPP_ASSISTANT_ENABLED: 'false',
    });
});
afterEach(() => { process.env = { ...env }; });

test('the deployment names what is missing, never a value; off by default', () => {
    expect(telegramAssistantDeployment()).toEqual({ ready: true, missing: [] });
    delete process.env.TELEGRAM_ASSISTANT_ENABLED;
    process.env.TELEGRAM_BOT_TOKEN = 'no-id';
    process.env.WHATSAPP_ASSISTANT_HASH_SECRET = 'short';
    expect(telegramAssistantDeployment()).toEqual({ ready: false, missing: ['TELEGRAM_ASSISTANT_ENABLED', 'TELEGRAM_BOT_TOKEN', 'WHATSAPP_ASSISTANT_HASH_SECRET'] });
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME = 'bad name"';
    expect(telegramBotUsername()).toBeNull();
});

test('the sender key has its own label: never the key of a WhatsApp number with the same digits', () => {
    expect(telegramSenderHash(996555000111)).toMatch(/^[0-9a-f]{64}$/);
    expect(telegramSenderHash(996555000111)).not.toBe(whatsAppPhoneHash('+996555000111'));
    expect(telegramSenderHash('0')).toBeNull();
    expect([telegramIdOf('tg:9001'), telegramIdOf('+996555000111'), telegramIdOf('tg:0'), telegramIdOf('tg:9x')]).toEqual([9001, null, null, null]);
});

test('an account only through a verified link, never through a number', async () => {
    const filters: unknown[][] = [];
    const client = (answer: unknown) => {
        const q = { select: () => q, eq: (...args: unknown[]) => { filters.push(args); return q; }, maybeSingle: async () => answer };
        return { from: () => q } as never;
    };
    expect(await findAccountByTelegram(client({ data: { id: USER }, error: null }), 'tg:9001')).toBe(USER);
    expect(filters).toEqual([['telegram_id', 9001], ['telegram_verified', true]]);
    expect(await findAccountByTelegram(client({ data: null, error: null }), 'tg:9001')).toBeNull();
    expect(await findAccountByTelegram(client({ data: { id: USER }, error: null }), '+996555000111')).toBeNull();
    await expect(findAccountByTelegram(client({ data: null, error: { message: 'x' } }), 'tg:9001')).rejects.toThrow('telegram_account_lookup_failed');
});

describe('sending', () => {
    const lease = { id: 'm1', lease_token: 't', attempts: 1, phone_hash: 'a'.repeat(64), sender: 'tg:1', kind: 'text' as const, message_text: 'x', button_id: null, profile_name: null, provider_timestamp: '', replies: null };
    function worker(send: jest.Mock) {
        let left = [lease];
        const finish = jest.fn(async () => undefined);
        const sleep = jest.fn(async (_ms: number) => undefined);
        return {
            finish, sleep,
            run: () => runBookingChatWorker({
                channel: 'telegram', logScope: 'x', send, sleep, resendWaitMs: 20_000, now: () => 0,
                store: { claim: async () => { const now = left; left = []; return now; }, beginReply: async (_l, replies) => replies, finish },
                handle: async () => ({ status: 'done', outcome: 'answered', replies: [{ text: 'a' }, { text: 'buttons' }] }),
            }),
        };
    }
    const limited = (seconds: number) => new ProviderDeliveryError('provider_rate_limited', 'retry', seconds);

    test('a short rate limit on the booking buttons: waits and sends them', async () => {
        const send = jest.fn().mockResolvedValueOnce('1').mockRejectedValueOnce(limited(3)).mockResolvedValueOnce('2');
        const w = worker(send);
        expect(await w.run()).toMatchObject({ replied: 1 });
        expect(w.sleep).toHaveBeenCalledWith(3000);
        expect(send).toHaveBeenCalledTimes(3);
        expect(w.finish).toHaveBeenCalledWith(lease, 'done', 'replied');
    });
    test('a long one, or an unclear answer: never a repeat', async () => {
        for (const failure of [limited(60), new ProviderDeliveryError('provider_outcome_unknown', 'ambiguous')]) {
            const send = jest.fn().mockResolvedValueOnce('1').mockRejectedValueOnce(failure);
            const w = worker(send);
            await w.run();
            expect(send).toHaveBeenCalledTimes(2);
            expect(w.finish).toHaveBeenCalledWith(lease, 'done', 'partial_reply');
        }
    });
    test('a person who blocked the bot: closed as failed, not repeated', async () => {
        const w = worker(jest.fn().mockRejectedValue(new ProviderDeliveryError('provider_http_403', 'failed')));
        expect(await w.run()).toMatchObject({ failed: 1, errors: 0 });
        expect(w.finish).toHaveBeenCalledWith(lease, 'failed', 'provider_http_403');
    });
});

describe('the shared cron', () => {
    const run = async () => {
        const response = await cronGET(new Request('https://example.invalid/api/cron/whatsapp-assistant', { headers: { authorization: 'Bearer unit-test-cron' } }));
        return { status: response.status, body: await response.json() as Record<string, unknown> };
    };
    const counts = { claimed: 1, replied: 1, ignored: 0, deferred: 0, failed: 0, errors: 0 };
    const whatsAppEnv = {
        WHATSAPP_ASSISTANT_ENABLED: 'true', WHATSAPP_ACCESS_TOKEN: 'unit-test', WHATSAPP_PHONE_NUMBER_ID: '1', WHATSAPP_ASSISTANT_NUMBER: '996555000111',
        WHATSAPP_APP_SECRET: 'unit-test', WHATSAPP_VERIFY_TOKEN: 'unit-test',
    };

    test('each channel runs by its own switch', async () => {
        jest.mocked(runTelegramAssistantOnce).mockResolvedValue(counts);
        expect(await run()).toEqual({ status: 200, body: { ok: true, enabled: true, telegram: counts } });
        expect(runWhatsAppAssistantOnce).not.toHaveBeenCalled();
        process.env.TELEGRAM_ASSISTANT_ENABLED = 'false';
        expect((await run()).body).toEqual({ ok: true, enabled: false });
    });

    test('a broken Telegram does not stop WhatsApp, and the other way round; the run is reported as failed', async () => {
        Object.assign(process.env, whatsAppEnv);
        jest.mocked(runTelegramAssistantOnce).mockRejectedValueOnce(new Error('x'));
        jest.mocked(runWhatsAppAssistantOnce).mockResolvedValueOnce(counts);
        expect((await run()).status).toBe(503);
        expect(runWhatsAppAssistantOnce).toHaveBeenCalledTimes(1);
        jest.mocked(runWhatsAppAssistantOnce).mockRejectedValueOnce(new Error('x'));
        jest.mocked(runTelegramAssistantOnce).mockResolvedValueOnce(counts);
        expect((await run()).status).toBe(503);
        expect(runTelegramAssistantOnce).toHaveBeenCalledTimes(2);
    });

    test('the health board calls the job off only when both are off', () => {
        const status = (values: Record<string, string>) => evaluateCronHealth([], new Date(), values).find((job) => job.job === 'whatsapp-assistant')?.status;
        expect(status({})).toBe('disabled');
        expect(status({ TELEGRAM_ASSISTANT_ENABLED: 'true' })).toBe('unobserved');
        expect(status({ WHATSAPP_ASSISTANT_ENABLED: 'true' })).toBe('unobserved');
    });
});

describe('settings', () => {
    const client = (data: unknown, error: unknown = null) => ({ rpc: jest.fn(async () => ({ data, error })) });
    const live = { global: true, enabled: true, in_plan: true, available: true, code: 'abc234' };

    test('the link carries the code and the page language; every call names the channel', async () => {
        const db = client(live);
        expect(await readTelegramBusinessUrl(db as never, BIZ, 'X', 'ky')).toBe('https://t.me/unit_test_bot?start=kb1_abc234_ky');
        expect(db.rpc).toHaveBeenCalledWith('whatsapp_assistant_status', { p_biz: BIZ, p_channel: 'telegram' });
        expect(await readTelegramSettings(db as never, BIZ, USER, 'X', 'ru'))
            .toEqual({ ok: true, data: { connected: true, enabled: true, in_plan: true, available: true, url: 'https://t.me/unit_test_bot?start=kb1_abc234_ru' } });
        await setTelegramEnabled(db as never, BIZ, USER, true, 'X', 'ru');
        expect(db.rpc).toHaveBeenLastCalledWith('whatsapp_assistant_set_enabled', { p_biz: BIZ, p_actor: USER, p_enabled: true, p_channel: 'telegram' });
    });

    test('a database without the migration, or the deployment off: no link, «unavailable», never a throw', async () => {
        const old = client(null, { code: 'PGRST202', message: 'Could not find the function' });
        expect(await readTelegramBusinessUrl(old as never, BIZ, 'X', 'ru')).toBeNull();
        expect(await readTelegramSettings(old as never, BIZ, USER, 'X', 'ru')).toEqual({ ok: false, reason: 'unavailable' });
        process.env.TELEGRAM_ASSISTANT_ENABLED = 'false';
        const db = client(live);
        expect(await readTelegramBusinessUrl(db as never, BIZ, 'X', 'ru')).toBeNull();
        expect(db.rpc).not.toHaveBeenCalled();
        expect(await setTelegramEnabled(db as never, BIZ, USER, true, 'X', 'ru')).toEqual({ ok: false, reason: 'not_connected' });
    });
});

describe('privacy', () => {
    const admin = (profile: Record<string, unknown>) => {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: profile, error: null }) };
        return { from: () => q, rpc: jest.fn(async (..._args: unknown[]) => ({ data: 1, error: null })), auth: { admin: { getUserById: async () => ({ data: { user: null } }) } } };
    };
    test('an account deletion forgets the linked Telegram too, an unverified one never', async () => {
        const db = admin({ whatsapp_phone: '+996700111222', whatsapp_verified: true, telegram_id: 9001, telegram_verified: true });
        await forgetWhatsAppAssistantForUser(db as never, USER);
        expect(db.rpc).toHaveBeenCalledWith('whatsapp_assistant_forget', { p_phone_hashes: [whatsAppPhoneHash('+996700111222'), telegramSenderHash(9001)] });
        const claim = admin({ telegram_id: 9001, telegram_verified: false });
        await forgetWhatsAppAssistantForUser(claim as never, USER);
        expect(claim.rpc).not.toHaveBeenCalled();
    });
    test('disconnecting Telegram forgets its chat; a failure does not break the disconnect', async () => {
        const db = admin({});
        await forgetTelegramAssistantChat(db as never, 9001);
        expect(db.rpc).toHaveBeenCalledWith('whatsapp_assistant_forget', { p_phone_hashes: [telegramSenderHash(9001)] });
        db.rpc.mockRejectedValueOnce(new Error('x'));
        await expect(forgetTelegramAssistantChat(db as never, 9001)).resolves.toBeUndefined();
    });
});
