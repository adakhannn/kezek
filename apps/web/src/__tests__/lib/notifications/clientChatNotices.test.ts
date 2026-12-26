/**
 * Notices of «Позвать сотрудника» (docs/assistant/ASSISTANT.md §v7): who is told, one channel a person, no words of the
 * conversation in them, the quiet hours of the team only, and what a failure leaves for the next run.
 */
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn(), removeInvalidPushToken: jest.fn() }));
jest.mock('@/lib/notifications/outboxTransport', () => ({ sendOutboxDelivery: jest.fn() }));
jest.mock('@/lib/notifications/teamDeliveries', () => ({ readContacts: jest.fn() }));
jest.mock('@/lib/businessManagerAccess', () => ({ listBusinessManagerUserIds: jest.fn() }));

import { listBusinessManagerUserIds } from '@/lib/businessManagerAccess';
import { runClientChatNoticeWorker } from '@/lib/notifications/clientChatNotices';
import { sendOutboxDelivery } from '@/lib/notifications/outboxTransport';
import { ProviderDeliveryError } from '@/lib/notifications/outboxTypes';
import { readContacts } from '@/lib/notifications/teamDeliveries';
import { listPushTokens } from '@/lib/pushTokens';

const DAY = () => new Date('2026-12-20T06:00:00Z'); // 12:00 in Bishkek
const NIGHT = () => new Date('2026-12-20T17:00:00Z'); // 23:00
const notice = (audience: 'staff' | 'client', sent: string[] = []) =>
    ({ id: 'n1', lease_token: 'l1', audience, thread_id: 't1', biz_id: 'b1', client_id: 'client', sent_user_ids: sent });
let rows: unknown[];
let finished: Record<string, unknown>[];
let unsent: unknown;
let marked: unknown[];
let closed: number;
const ROWS: Record<string, unknown> = {
    businesses: { name: 'Салон', slug: 'salon', owner_id: 'owner', tz: 'Asia/Bishkek' },
    profiles: { full_name: 'Айша' },
};
const admin = {
    from: (table: string) => {
        const chain: Record<string, unknown> = { maybeSingle: async () => ({ data: ROWS[table] ?? null, error: null }) };
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: [{ user_id: 'desk', branch_id: 'br1' }, { user_id: 'owner', branch_id: 'br1' }], error: null });
        return chain;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === 'client_chat_claim_notices') return { data: rows, error: null };
        if (name === 'client_chat_telegram_unsent') return { data: unsent, error: null };
        if (name === 'client_chat_telegram_sent') { marked.push(args.p_message); return { data: null, error: null }; }
        if (name === 'client_chat_client_close') { closed += 1; return { data: true, error: null }; }
        finished.push(args);
        return { data: args.p_outcome === 'retry' ? 'pending' : args.p_outcome, error: null };
    },
};
const run = (now = DAY) => runClientChatNoticeWorker({ admin: admin as never, now });
const deliveries = () => jest.mocked(sendOutboxDelivery).mock.calls.map(([, delivery]) => delivery);

beforeEach(() => {
    jest.clearAllMocks();
    process.env.EMAIL_FROM = 'Kelchi <no-reply@kezek.test>';
    rows = [notice('staff')];
    finished = [];
    unsent = null;
    marked = [];
    closed = 0;
    ROWS.profiles = { full_name: 'Айша' };
    jest.mocked(listBusinessManagerUserIds).mockResolvedValue(['owner', 'admin']);
    jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'owner', token: 'ExponentPushToken[o]' }] as never);
    jest.mocked(readContacts).mockResolvedValue(new Map([
        ['owner', { locale: 'ru', telegramId: 1, emails: ['o@kezek.test'] }],
        ['admin', { locale: 'ru', telegramId: 2, emails: ['a@kezek.test'] }],
        ['desk', { locale: 'ky', telegramId: null, emails: ['d@kezek.test'] }],
        ['client', { locale: 'en', telegramId: 3, emails: [] }],
    ]) as never);
    jest.mocked(sendOutboxDelivery).mockResolvedValue(undefined as never);
});
afterAll(() => { delete process.env.EMAIL_FROM; });

test('the team: one channel each, the first that reaches them, with the way to their own screen', async () => {
    expect(await run()).toMatchObject({ claimed: 1, sent: 1, errors: 0 });
    const [push, telegram, email] = deliveries();
    expect(deliveries().map(({ channel }) => channel)).toEqual(['push', 'telegram', 'email']);
    expect(push.payload).toMatchObject({ title: 'Клиент ждёт ответа в чате', body: 'Айша пишет вам в чате «Салон».', data: { type: 'client_chat', bizId: 'b1', threadId: 't1' } });
    expect(JSON.stringify(telegram.payload)).toContain('/dashboard/messages');
    expect(JSON.stringify(email.payload)).toContain('/administrator/messages?branch=br1');
    expect(finished).toEqual([expect.objectContaining({ p_outcome: 'sent', p_sent_user_ids: ['owner', 'admin', 'desk'] })]);
});

test('the client: their language and the chat of the business', async () => {
    rows = [notice('client')];
    await run(NIGHT);
    expect(deliveries()).toHaveLength(1);
    expect(deliveries()[0].payload).toMatchObject({ chat_id: 3, text: expect.stringContaining('You have an answer in the chat') });
    expect(JSON.stringify(deliveries()[0].payload)).toContain('/b/salon?chat=staff');
});

describe('a conversation held in Telegram', () => {
    beforeEach(() => {
        rows = [notice('client')];
        unsent = { ended: true, messages: [{ id: 7, text: 'Здравствуйте!' }, { id: 8, text: 'Приходите в 15:00' }] };
        ROWS.profiles = { telegram_id: 3, telegram_verified: true, preferred_locale: 'ru' };
    });

    test('the answers themselves go to the chat in order, then the end', async () => {
        expect(await run(NIGHT)).toMatchObject({ sent: 1, errors: 0 });
        expect(deliveries().map(({ payload }) => (payload as { text: string }).text)).toEqual([
            '«Салон»:\nЗдравствуйте!', '«Салон»:\nПриходите в 15:00', '«Салон» завершили разговор. Дальше отвечает бот.']);
        expect(marked).toEqual([7, 8]);
    });

    test('in the language of that conversation', async () => {
        process.env.WHATSAPP_ASSISTANT_HASH_SECRET = 'x'.repeat(40);
        ROWS.whatsapp_assistant_contacts = { locale: 'en' };
        await run();
        delete ROWS.whatsapp_assistant_contacts;
        expect((deliveries().at(-1)?.payload as { text: string }).text).not.toContain('завершили разговор');
    });

    test('a failure goes on later from the first one not sent; a blocked bot ends the conversation', async () => {
        jest.mocked(sendOutboxDelivery).mockResolvedValueOnce(undefined as never).mockRejectedValueOnce(new ProviderDeliveryError('down', 'retry' as never));
        expect(await run()).toMatchObject({ retried: 1 });
        expect([marked, closed]).toEqual([[7], 0]);
        jest.mocked(sendOutboxDelivery).mockReset();
        jest.mocked(sendOutboxDelivery).mockRejectedValueOnce(new ProviderDeliveryError('blocked', 'permanent' as never));
        await run();
        expect([marked, closed, finished.at(-1)]).toEqual([[7], 1, expect.objectContaining({ p_outcome: 'failed' })]);
    });

    test('a Telegram unlinked since: an ordinary notice', async () => {
        ROWS.profiles = { telegram_id: null, telegram_verified: false, preferred_locale: 'ru' };
        await run();
        expect((deliveries()[0].payload as { text: string }).text).toContain('You have an answer in the chat');
    });
});

test('at night the team is told in the morning', async () => {
    expect(await run(NIGHT)).toMatchObject({ deferred: 1, sent: 0 });
    expect(deliveries()).toEqual([]);
    expect(finished[0]).toMatchObject({ p_outcome: 'retry', p_due_at: '2026-12-21T03:00:00.000Z' });
});

test('a failure is tried again for that person only; an unknown outcome is not', async () => {
    jest.mocked(sendOutboxDelivery).mockImplementation(async (_event, { channel }) => {
        if (channel === 'telegram') throw new ProviderDeliveryError('down', 'retry' as never);
        if (channel === 'email') throw new ProviderDeliveryError('timeout', 'ambiguous' as never);
        return undefined as never;
    });
    expect(await run()).toMatchObject({ retried: 1 });
    expect(finished[0]).toMatchObject({ p_outcome: 'retry', p_sent_user_ids: ['owner', 'desk'] });
    jest.mocked(sendOutboxDelivery).mockReset();
    rows = [notice('staff', ['owner', 'desk'])];
    await run();
    expect(deliveries().map(({ channel }) => channel)).toEqual(['telegram']);
});

test('nobody to reach is skipped, and a database without the migration is not an error', async () => {
    rows = [notice('client')];
    jest.mocked(readContacts).mockResolvedValue(new Map());
    expect(await run()).toMatchObject({ skipped: 1 });
    const old = { rpc: async () => ({ data: null, error: { code: 'PGRST202' } }) };
    expect(await runClientChatNoticeWorker({ admin: old as never })).toMatchObject({ unavailable: true, errors: 0 });
});
