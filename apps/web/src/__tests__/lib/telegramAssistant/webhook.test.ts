import { NextRequest } from 'next/server';

import { telegramSenderHash } from '@/lib/telegramAssistant/config';
import { openTelegramChat } from '@/lib/notifications/telegramRecipients';
import { telegramAssistantText } from '@/lib/telegramAssistant/messages';
import { parseTelegramAssistantUpdate } from '@/lib/telegramAssistant/parse';
import { runTelegramAssistantInBackground } from '@/lib/telegramAssistant/service';
import { runTelegramWebhookPostHttp } from '@/lib/telegramWebhookHttpService';

/*
 * The shared bot webhook with the booking assistant on and off (docs/assistant/TELEGRAM_ASSISTANT.md): every sign-in and link
 * update takes the same way in both cases, the assistant takes only its own, and no failure of it breaks the webhook.
 */

const mockAfter = jest.fn();
jest.mock('next/server', () => ({ ...jest.requireActual('next/server'), after: (run: unknown) => mockAfter(run) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/notifications/telegramRecipients', () => ({ openTelegramChat: jest.fn(async () => undefined) }));
jest.mock('@/lib/telegramAssistant/service', () => ({ runTelegramAssistantInBackground: jest.fn(), reportTelegramAssistantSchemaMissing: jest.fn() }));
const mockCalls: unknown[][] = [];
jest.mock('@/lib/telegramBotApiService', () => ({
    sendTelegramBotMessage: async (p: unknown) => { mockCalls.push(['send', p]); return { message_id: 1 }; },
    editTelegramBotMessageText: async (p: unknown) => { mockCalls.push(['edit', p]); },
    answerTelegramCallbackQuery: async (p: unknown) => { mockCalls.push(['answer', p]); },
}));
jest.mock('@/lib/telegramProfileLinkService', () => ({
    profileLinkErrorMessage: () => 'error', transitionProfileLink: async (p: unknown) => { mockCalls.push(['profile', p]); return { status: 'approved' }; },
}));
jest.mock('@/lib/telegramWebLoginService', () => ({
    webLoginCode: () => '1234', transitionWebLogin: async (...p: unknown[]) => { mockCalls.push(['web', ...p]); return { status: 'approved' }; },
}));
jest.mock('@/lib/telegramMobileAuthAttemptService', () => ({
    getTelegramMobileAuthAttempt: async (nonce: string) => { mockCalls.push(['attempt', nonce]); return { status: 'pending', source: null, createdAt: 0 }; },
    attachTelegramMobileAuthAttemptTelegramContext: async (p: unknown) => { mockCalls.push(['attach', p]); return { ok: true, attempt: { nonce: 'n', source: null, createdAt: 0 } }; },
}));
jest.mock('@/lib/telegramMobileCallbackRouteService', () => ({
    runTelegramMobileCallbackRoute: async (p: unknown) => { mockCalls.push(['mobile', p]); return { ok: true, payload: { status: 'approved' } }; },
}));
jest.mock('@/lib/telegramAuthAuditLogService', () => ({ writeTelegramAuthAuditEvent: async () => undefined }));
const mockRpc = jest.fn();
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: () => ({ rpc: (...args: unknown[]) => ({ abortSignal: () => mockRpc(...args) }) }) }));

const env = { ...process.env };
const realFetch = global.fetch;
const bot = jest.fn();
const answer = (outcome: string) => mockRpc.mockImplementation(async () => ({ data: { outcome }, error: null }));
function switchOn(on: boolean) {
    Object.assign(process.env, {
        TELEGRAM_ASSISTANT_ENABLED: on ? 'true' : 'false', TELEGRAM_BOT_TOKEN: '42:unit-test', TELEGRAM_WEBHOOK_SECRET: 'unit-test-webhook',
        NEXT_PUBLIC_TELEGRAM_BOT_USERNAME: 'unit_test_bot', WHATSAPP_ASSISTANT_HASH_SECRET: 'unit-test-hash-secret-0123456789abcdef',
        ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'unit-test', NEXT_PUBLIC_TELEGRAM_BOT_LINK_ENABLED: 'true', NEXT_PUBLIC_TELEGRAM_BOT_LOGIN_ENABLED: 'true',
    });
}
beforeEach(() => {
    mockCalls.length = 0;
    mockRpc.mockReset();
    mockAfter.mockReset();
    bot.mockReset();
    answer('taken');
    bot.mockResolvedValue({ ok: true });
    global.fetch = bot as unknown as typeof fetch;
    switchOn(true);
});
afterEach(() => { process.env = { ...env }; });
afterAll(() => { global.fetch = realFetch; });

const user = { id: 9001, first_name: 'Айгерим', last_name: 'Т', language_code: 'ky-KG', is_bot: false };
const chat = { id: 9001, type: 'private' };
// 15 December 2026, before the clock of the tests that need one.
const SENT = 1_781_500_000;
const message = (text: string, extra: Record<string, unknown> = {}) => ({ update_id: 700, message: { message_id: 1, date: SENT, chat, from: user, text, ...extra } });
const callback = (data: string, extra: Record<string, unknown> = {}) => ({ update_id: 701, callback_query: { id: 'cb', data, from: user, message: { message_id: 2, date: SENT, chat }, ...extra } });
const post = async (update: unknown) => (await runTelegramWebhookPostHttp(new NextRequest('http://localhost/api/webhooks/telegram', {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'unit-test-webhook' }, body: JSON.stringify(update),
}))).status;
const taken = () => mockRpc.mock.calls.map(([name, args]) => [name, (args as { p_message: Record<string, unknown> }).p_message]);
const botCalls = () => bot.mock.calls.map(([url, init]) => [String(url).split('/').pop(), JSON.parse((init as { body: string }).body)]);

describe('a chat that was closed is open again when its person writes (B-125)', () => {
    const opened = () => jest.mocked(openTelegramChat).mock.calls.map(([, id]) => id);
    beforeEach(() => jest.mocked(openTelegramChat).mockClear());

    test.each([true, false])('any message in the own chat, the assistant on = %s', async (on) => {
        switchOn(on);
        expect(await post(message('Привет'))).toBe(200);
        expect(await post(message('/start'))).toBe(200);
        expect(opened()).toEqual([9001, 9001]);
    });

    test('not a message of a group, of somebody else, without a sender, nor a pressed button', async () => {
        for (const extra of [{ chat: { id: -100, type: 'supergroup' } }, { chat: { id: 9001, type: 'group' } }, { from: { ...user, id: 9002 } }, { from: undefined }]) await post(message('Привет', extra));
        await post(callback('unknown'));
        expect(opened()).toEqual([]);
    });
});

describe('sign-in and linking are untouched', () => {
    const token = 'A'.repeat(32);
    const updates = {
        'profile link start': message(`/start kl1_${token}`), 'profile link approve': callback(`kl1:ok:${token}`), 'profile link refuse': callback(`kl1:no:${token}`),
        'web login start': message(`/start kw1_${token}`), 'web login approve': callback(`kw1:ok:${token}`), 'web login refuse': callback(`kw1:no:${token}`),
        'mobile start': message(`/start km1_${token}`), 'mobile approve': callback(`km1c:ok:${token}`), 'mobile cancel': callback(`km1c:cancel:${token}`),
        'unknown payload': message('/start something'), 'damaged link payload': message('/start kl1_short'), 'unknown button': callback('zz:1'),
    };
    test.each(Object.entries(updates))('%s: the same calls with the assistant on and off, nothing stored', async (_name, update) => {
        switchOn(false);
        expect(await post(update)).toBe(200);
        const off = JSON.stringify(mockCalls);
        expect(mockCalls.length).toBeGreaterThan(0);
        mockCalls.length = 0;
        switchOn(true);
        expect(await post(update)).toBe(200);
        expect(JSON.stringify(mockCalls)).toBe(off);
        expect(mockRpc).not.toHaveBeenCalled();
        expect(bot).not.toHaveBeenCalled();
    });

    test('the webhook secret still guards everything', async () => {
        const response = await runTelegramWebhookPostHttp(new NextRequest('http://localhost/api/webhooks/telegram', {
            method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'wrong' }, body: JSON.stringify(message('Привет')),
        }));
        expect(response.status).toBe(403);
        expect(mockRpc).not.toHaveBeenCalled();
    });
});

describe('switched off (deployment, platform or no migration)', () => {
    test.each([
        ['deployment', () => switchOn(false)],
        ['platform', () => { answer('off'); }],
        ['no migration', () => { mockRpc.mockImplementation(async () => ({ data: null, error: { code: 'PGRST202', message: 'not found' } })); }],
    ])('%s: the bot behaves as before, its own link and button say «not available»', async (_name, turnOff) => {
        turnOff();
        await post(message('Привет'));
        expect(mockCalls).toEqual([]);
        expect(bot).not.toHaveBeenCalled();
        await post(message('/start'));
        expect(mockCalls).toEqual([['send', { chatId: 9001, text: expect.stringContaining('Telegram аркылуу кирүүнү ачып') }]]);
        await post(message('/start kb1_abc234_en'));
        await post(callback('kb1:c:00000000-0000-4000-8000-0000000000f1'));
        expect(mockCalls).toHaveLength(1);
        expect(botCalls()).toEqual([
            ['sendMessage', { chat_id: 9001, text: expect.stringContaining('not available') }],
            ['answerCallbackQuery', { callback_query_id: 'cb', text: expect.any(String) }],
        ]);
        expect(mockAfter).not.toHaveBeenCalled();
    });
});

describe('switched on', () => {
    test.each([
        ['text', message('Хочу на стрижку'), { route: 'conversation', kind: 'text', text: 'Хочу на стрижку' }],
        ['business link', message('/start kb1_abc234_en'), { route: 'code', kind: 'text', text: '/start kb1_abc234_en' }],
        ['damaged business link', message('/start kb1_zz'), { route: 'command', kind: 'text', text: '/start ky' }],
        ['command', message('/book@unit_test_bot'), { route: 'command', kind: 'text', text: '/book ky' }],
        ['unknown command', message('/settings'), { route: 'command', kind: 'text', text: '/help ky' }],
        ['photo', message('', { text: undefined, photo: [{}], caption: 'вот так' }), { route: 'media', kind: 'other', text: null }],
        ['button', callback('kb1:s:00000000-0000-4000-8000-00000000b122'), { route: 'button', kind: 'button', button_id: 'kb1:s:00000000-0000-4000-8000-00000000b122' }],
        ['damaged button', callback('kb1:<script>'), { route: 'button', kind: 'button', button_id: 'kb1:z:unknown' }],
    ])('%s is stored and handled after the answer', async (_name, update, expected) => {
        expect(await post(update)).toBe(200);
        expect(taken()).toEqual([['telegram_assistant_receive', expect.objectContaining({
            ...expected, message_id: `tg:42:${update.update_id}`, provider_seq: update.update_id, sender: 'tg:9001', phone_hash: telegramSenderHash(9001), profile_name: 'Айгерим Т',
        })]]);
        expect(mockAfter).toHaveBeenCalledWith(runTelegramAssistantInBackground);
        expect(mockCalls).toEqual([]);
        expect(botCalls()).toEqual('callback_query' in update ? [['answerCallbackQuery', { callback_query_id: 'cb' }]] : []);
    });

    test('a press is dated by its arrival, a text by Telegram; a clock ahead is not believed', () => {
        const clock = (SENT + 100) * 1000;
        const at = (update: unknown) => parseTelegramAssistantUpdate(update, () => clock)?.message?.provider_timestamp;
        expect(at(callback('kb1:l:list'))).toBe(new Date(clock).toISOString());
        expect(at(message('Привет'))).toBe(new Date(SENT * 1000).toISOString());
        expect(at(message('Привет', { date: SENT + 9999 }))).toBe(new Date(clock).toISOString());
    });

    test.each([
        ['own contact', { user_id: 9001, phone_number: '996555000111' }, {}, '+996555000111'],
        ['own contact with spaces', { user_id: 9001, phone_number: '+996 555 000-111' }, {}, '+996555000111'],
        ['somebody else\'s contact', { user_id: 9002, phone_number: '996555000222' }, {}, null],
        ['a contact without an account', { phone_number: '996555000222' }, {}, null],
        ['a forwarded contact', { user_id: 9001, phone_number: '996555000111' }, { forward_origin: { type: 'user' } }, null],
        ['not a number', { user_id: 9001, phone_number: 'abc' }, {}, null],
    ])('%s', async (_name, contact, extra, number) => {
        await post(message('', { text: undefined, contact, ...extra }));
        expect(taken()[0][1]).toMatchObject({ route: 'contact', kind: 'contact', text: number });
        if (number === null) expect(JSON.stringify(mockRpc.mock.calls)).not.toMatch(/555000/);
    });

    test.each([
        ['group', message('Привет', { chat: { id: -100, type: 'group' } })],
        ['channel post', { update_id: 1, channel_post: { text: 'x', chat: { id: -1, type: 'channel' } } }],
        ['edited message', { update_id: 1, edited_message: message('Привет').message }],
        ['another bot', message('Привет', { from: { ...user, is_bot: true } })],
        ['somebody else in the chat', message('Привет', { from: { ...user, id: 9002 } })],
        ['service message', message('', { text: undefined, pinned_message: {} })],
        ['no sender', message('Привет', { from: undefined })],
        ['nonsense', { update_id: 'x', message: 'x' }],
    ])('%s: not read', async (_name, update) => {
        expect(parseTelegramAssistantUpdate(update)).toBeNull();
        expect(await post(update)).toBe(200);
        expect(mockRpc).not.toHaveBeenCalled();
    });

    test('flood and STOP: no worker run, no message; the button spinner stops, a flooded press says why', async () => {
        for (const outcome of ['flood', 'ignored']) {
            answer(outcome);
            await post(message('Привет'));
            await post(callback('kb1:l:list'));
        }
        expect(mockAfter).not.toHaveBeenCalled();
        expect(botCalls()).toEqual([
            ['answerCallbackQuery', { callback_query_id: 'cb', text: telegramAssistantText('ky', 'tooFast') }],
            ['answerCallbackQuery', { callback_query_id: 'cb' }],
        ]);
        // Telegram's limit for the text of a callback answer.
        for (const locale of ['ru', 'ky', 'en'] as const) expect(telegramAssistantText(locale, 'tooFast').length).toBeLessThanOrEqual(200);
    });

    test('the database fails: one more try, then a short «try again»; Telegram still gets 200', async () => {
        mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'reset' } });
        expect(await post(message('Привет'))).toBe(200);
        expect(mockRpc).toHaveBeenCalledTimes(2);
        expect(mockAfter).toHaveBeenCalledTimes(1);
        expect(bot).not.toHaveBeenCalled();
        mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'reset' } }));
        expect(await post(message('Привет'))).toBe(200);
        expect(botCalls()).toEqual([['sendMessage', { chat_id: 9001, text: expect.any(String) }]]);
    });

    test('a failing bot call changes nothing', async () => {
        bot.mockRejectedValue(new Error('timeout'));
        expect(await post(callback('kb1:l:list'))).toBe(200);
        expect(mockAfter).toHaveBeenCalledTimes(1);
    });

    test('no log line carries the id, the number or the text', async () => {
        const { logError, logWarn } = jest.requireMock('@/lib/log') as { logError: jest.Mock; logWarn: jest.Mock };
        mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'reset' } }));
        bot.mockRejectedValue(new Error('timeout'));
        await post(message('', { text: undefined, contact: { user_id: 9001, phone_number: '996555000111' } }));
        await post(message('Секретный текст'));
        expect(logError).toHaveBeenCalled();
        expect(JSON.stringify([logError.mock.calls, logWarn.mock.calls])).not.toMatch(/9001|555000|Секретный|Айгерим|42:/);
    });
});
