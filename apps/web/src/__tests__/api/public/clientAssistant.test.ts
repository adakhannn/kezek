/**
 * «Записаться в чате» (docs/assistant/ASSISTANT.md §v3, docs/api/BOOKING_AND_CATALOG.md): the salon page's status
 * check, the client chat (SSE), confirm / cancel of a chat draft and the owner's settings. The salon always comes from
 * the slug on the server and the client from the session; the Anthropic SDK and the booking command are mocked.
 */
import { createHash } from 'node:crypto';

import { GET as statusGET } from '@/app/api/public/salons/[slug]/assistant/route';
import { POST as chatPOST } from '@/app/api/public/salons/[slug]/assistant/chat/route';
import { POST as confirmPOST } from '@/app/api/public/salons/[slug]/assistant/drafts/[id]/confirm/route';
import { POST as cancelPOST } from '@/app/api/public/salons/[slug]/assistant/drafts/[id]/cancel/route';
import { GET as settingsGET, POST as settingsPOST } from '@/app/api/dashboard/client-assistant/route';
import { parseSseFrames, type AssistantSseEvent } from '@/lib/assistant/assistantSse';
import { clientChatViewerKey } from '@/lib/assistant/clientAssistantHttpService';
import { BizAccessError } from '@/lib/authDiagnostics';
import { resetWhatsAppSwitchCache } from '@/lib/whatsappAssistant/settings';

jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn() }));
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn(), resolveOptionalRequestUser: jest.fn() }));
jest.mock('@/lib/publicBusinessPageData', () => ({ readPublicBusinessPage: jest.fn() }));
jest.mock('@/lib/publicBranchHours', () => ({ readBranchWeekHours: jest.fn(async () => ({})) }));
jest.mock('@/lib/quickHoldHttpService', () => ({ createSignedInQuickHold: jest.fn() }));
jest.mock('@/lib/bookingRequestService', () => ({ isFinalBookingFailure: jest.fn(() => false) }));
jest.mock('@/lib/rateLimit', () => ({
    checkRateLimit: jest.fn(),
    checkVerifiedUserRateLimits: jest.fn(),
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    RateLimitConfigs: { publicRead: {}, normal: {} },
}));
jest.mock('@/lib/assistant/assistantClient', () => ({ createAssistantClient: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { getBizContextForManagers } = jest.requireMock('@/lib/authBiz');
const { getServiceClient } = jest.requireMock('@/lib/supabaseService');
const { createSupabaseAnonClient } = jest.requireMock('@/lib/supabaseHelpers');
const { resolveRequestAuthContext, resolveOptionalRequestUser } = jest.requireMock('@/lib/requestAuthContext');
const { readPublicBusinessPage } = jest.requireMock('@/lib/publicBusinessPageData');
const { createSignedInQuickHold } = jest.requireMock('@/lib/quickHoldHttpService');
const { checkRateLimit, checkVerifiedUserRateLimits } = jest.requireMock('@/lib/rateLimit');
const { createAssistantClient } = jest.requireMock('@/lib/assistant/assistantClient');

const BIZ = '00000000-0000-4000-8000-00000000b122';
const BRANCH = '00000000-0000-4000-8000-0000000000b1';
const SERVICE = '00000000-0000-4000-8000-0000000000c1';
const STAFF = '00000000-0000-4000-8000-0000000000d1';
const CLIENT = '00000000-0000-4000-8000-0000000000e1';
const USAGE = '00000000-0000-4000-8000-0000000000aa';
const DRAFT = '00000000-0000-4000-8000-0000000000f1';
const BOOKING = '00000000-0000-4000-8000-000000000b01';
const ENV = { ...process.env };
/** A configured «Запись через WhatsApp» deployment (test values only). */
const WHATSAPP_ENV = {
    WHATSAPP_ASSISTANT_ENABLED: 'true', WHATSAPP_ACCESS_TOKEN: 'test-token-not-real', WHATSAPP_PHONE_NUMBER_ID: '1234567890',
    WHATSAPP_ASSISTANT_NUMBER: '+996 555 000 111', WHATSAPP_APP_SECRET: 'test-secret-not-real', WHATSAPP_ASSISTANT_HASH_SECRET: 'test-hash-secret-not-real-0123456789', WHATSAPP_VERIFY_TOKEN: 'test-verify-not-real',
};
/** «Запись через Telegram»: the deployment settings on top of the chat and the hash key (docs/assistant/TELEGRAM_ASSISTANT.md). */
const TELEGRAM_ENV = {
    TELEGRAM_ASSISTANT_ENABLED: 'true', TELEGRAM_BOT_TOKEN: '42:test-token-not-real', TELEGRAM_WEBHOOK_SECRET: 'test-webhook-not-real', NEXT_PUBLIC_TELEGRAM_BOT_USERNAME: 'unit_test_bot',
};

const rpc = jest.fn();
const userRpc = jest.fn();
const stream = jest.fn();
const sent: Array<{ messages: Array<{ role: string; content: unknown }>; tools?: Array<{ name: string }>; system?: unknown }> = [];

/** A thenable query that records its filters and answers `rows`. */
function query(rows: unknown[], log: Array<[string, unknown[]]>) {
    const q: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'gte', 'order', 'limit']) {
        q[method] = (...args: unknown[]) => { log.push([method, args]); return q; };
    }
    q.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
    q.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
    return q;
}

let anonLog: Array<[string, unknown[]]> = [];
let businessRows: unknown[] = [];

function salon(overrides: Record<string, unknown> = {}) {
    return {
        biz: { id: BIZ, slug: 'test-2', name: 'Тестовый бизнес 2', tz: 'Asia/Bishkek', description: null, address: null, phones: [], contact_phone: null, contact_whatsapp: null, website_url: null },
        branches: [{ id: BRANCH, name: 'Центр', address: 'ул. 1', inherit_business_contacts: true }],
        services: [{ id: SERVICE, name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 60, price_from: 800, price_to: 800, branch_id: BRANCH }],
        staff: [{ id: STAFF, full_name: 'Азамат', branch_id: BRANCH }],
        bookable: true,
        ...overrides,
    };
}

function replies(list: Array<{ text?: string[]; tool?: string; input?: unknown; stop?: string; error?: Error }>) {
    let index = 0;
    stream.mockImplementation((params: unknown) => {
        sent.push(JSON.parse(JSON.stringify(params)));
        const reply = list[Math.min(index, list.length - 1)];
        index += 1;
        const handlers: Array<(t: string) => void> = [];
        return {
            on(event: string, handler: (t: string) => void) { if (event === 'text') handlers.push(handler); return this; },
            async finalMessage() {
                for (const t of reply.text ?? []) handlers.forEach((h) => h(t));
                if (reply.error) throw reply.error;
                return {
                    model: 'claude-haiku-5-5',
                    stop_reason: reply.stop ?? (reply.tool ? 'tool_use' : 'end_turn'),
                    content: [
                        ...(reply.text ?? []).map((t) => ({ type: 'text', text: t })),
                        ...(reply.tool ? [{ type: 'tool_use', id: `tu${index}`, name: reply.tool, input: reply.input ?? {} }] : []),
                    ],
                    usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 500, cache_creation_input_tokens: 0 },
                };
            },
        };
    });
}

function rpcAnswers(answers: Record<string, { data?: unknown; error?: unknown }>) {
    rpc.mockImplementation(async (name: string) => {
        const answer = answers[name] ?? { data: null, error: null };
        return { data: answer.data ?? null, error: answer.error ?? null };
    });
}

const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) });
const chat = (body: unknown = { messages: [{ role: 'user', content: 'Сколько стоит стрижка?' }], locale: 'ru' }, slug = 'test-2') =>
    chatPOST(new Request(`http://localhost/api/public/salons/${slug}/assistant/chat`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), ctx({ slug }));
const confirm = (id = DRAFT, headers: Record<string, string> = {}) =>
    confirmPOST(new Request(`http://localhost/api/public/salons/test-2/assistant/drafts/${id}/confirm`, { method: 'POST', headers }), ctx({ slug: 'test-2', id }));
const cancel = (id = DRAFT) =>
    cancelPOST(new Request(`http://localhost/api/public/salons/test-2/assistant/drafts/${id}/cancel`, { method: 'POST' }), ctx({ slug: 'test-2', id }));
const events = async (response: Response): Promise<AssistantSseEvent[]> => parseSseFrames(await response.text()).frames;
const settleCall = () => rpc.mock.calls.find(([name]) => name === 'client_assistant_settle_message')?.[1];

beforeEach(() => {
    resetWhatsAppSwitchCache();
    jest.clearAllMocks();
    sent.length = 0;
    anonLog = [];
    businessRows = [{ id: BIZ }];
    process.env = { ...ENV, ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'test-key-not-real' };
    createSupabaseAnonClient.mockImplementation(() => ({
        from: (table: string) => {
            anonLog.push(['from', [table]]);
            return query(table === 'businesses' ? businessRows : [], anonLog);
        },
        rpc: jest.fn(),
    }));
    resolveOptionalRequestUser.mockResolvedValue({ id: CLIENT });
    resolveRequestAuthContext.mockResolvedValue({ user: { id: CLIENT }, supabase: { rpc: userRpc, from: jest.fn(() => query([], [])) } });
    readPublicBusinessPage.mockResolvedValue(salon());
    getServiceClient.mockReturnValue({ rpc, from: jest.fn() });
    checkVerifiedUserRateLimits.mockResolvedValue({ success: true });
    checkRateLimit.mockResolvedValue({ success: true });
    createAssistantClient.mockReturnValue({ beta: { messages: { stream } } });
    rpcAnswers({
        client_assistant_status: { data: { enabled: true, available: true } },
        client_assistant_reserve_message: { data: { allowed: true, usage_id: USAGE } },
        client_assistant_settle_message: { data: true },
    });
    replies([{ text: ['Стрижка стоит 800 сом.'] }]);
});

afterAll(() => { process.env = ENV; });

describe('GET /api/public/salons/[slug]/assistant', () => {
    const status = (slug = 'test-2') => statusGET(new Request(`http://localhost/api/public/salons/${slug}/assistant`), ctx({ slug }));

    test('on: enabled and the viewer key (a hash, never the user id), the business resolved from the slug', async () => {
        const response = await status();
        const body = await response.json();
        expect(body).toEqual({ ok: true, enabled: true, viewer: clientChatViewerKey(CLIENT), guest_token: null, whatsapp_url: null, telegram_url: null, staff_chat: { enabled: false, open: false } });
        expect(body.viewer).toMatch(/^[0-9a-f]{24}$/);
        expect(JSON.stringify(body)).not.toContain(CLIENT);
        expect(clientChatViewerKey('00000000-0000-4000-8000-0000000000e2')).not.toBe(body.viewer);
        expect(rpc).toHaveBeenCalledWith('client_assistant_status', { p_biz: BIZ });
        expect(anonLog).toEqual(expect.arrayContaining([['eq', ['slug', 'test-2']], ['eq', ['is_approved', true]]]));
    });

    test('staff_chat: whether a person may be called and whether this client already talks to one', async () => {
        rpcAnswers({ client_assistant_status: { data: { enabled: true, available: true } }, client_chat_status: { data: { enabled: true, open: true } } });
        expect((await (await status()).json()).staff_chat).toEqual({ enabled: true, open: true });
        expect(rpc).toHaveBeenCalledWith('client_chat_status', { p_biz: BIZ, p_client: CLIENT });
    });

    test('the answer names the button only for a page that has it', async () => {
        const told = async (extra: object) => {
            sent.length = 0;
            await (await chat({ messages: [{ role: 'user', content: 'Позовите человека' }], locale: 'ru', ...extra })).text();
            return JSON.stringify(sent[0].messages).includes('Позвать сотрудника');
        };
        expect([await told({}), await told({ staff_button: true })]).toEqual([false, true]);
    });

    test('a guest sees the entry too (viewer null)', async () => {
        resolveOptionalRequestUser.mockResolvedValue(null);
        expect(await (await status()).json()).toEqual({ ok: true, enabled: true, viewer: null, guest_token: null, whatsapp_url: null, telegram_url: null, staff_chat: { enabled: false, open: false } });
    });

    test('deployment gate off: answered before the session is read', async () => {
        process.env.ASSISTANT_ENABLED = 'false';
        expect(await (await status()).json()).toEqual({ ok: true, enabled: false, viewer: null, guest_token: null, whatsapp_url: null, telegram_url: null, staff_chat: null });
        expect(resolveOptionalRequestUser).not.toHaveBeenCalled();
    });

    test('«Записаться через WhatsApp»: the wa.me link with the salon code once WhatsApp is connected and the salon has it on', async () => {
        Object.assign(process.env, WHATSAPP_ENV);
        businessRows = [{ id: BIZ, name: 'Тестовый бизнес 1' }];
        rpcAnswers({
            client_assistant_status: { data: { enabled: true, available: true } },
            whatsapp_assistant_status: { data: { available: true, code: 'abc234' } },
        });
        const body = await (await status()).json();
        expect(body.whatsapp_url).toMatch(/^https:\/\/wa\.me\/996555000111\?text=/);
        expect(decodeURIComponent(body.whatsapp_url.split('?text=')[1])).toContain('#k-abc234');
        expect(rpc).toHaveBeenCalledWith('whatsapp_assistant_status', { p_biz: BIZ });
        // Turned off in the salon, by the platform switch or out of messages: no button; a failure is no button either.
        rpcAnswers({ client_assistant_status: { data: { enabled: true, available: true } }, whatsapp_assistant_status: { data: { available: false, code: 'abc234' } } });
        expect(await (await status()).json()).toMatchObject({ enabled: true, whatsapp_url: null });
        rpcAnswers({ client_assistant_status: { data: { enabled: true, available: true } }, whatsapp_assistant_status: { error: { code: 'XX000', message: 'boom' } } });
        expect(await (await status()).json()).toMatchObject({ enabled: true, whatsapp_url: null });
        // Deployment not configured (no number): never asked.
        delete process.env.WHATSAPP_ASSISTANT_NUMBER;
        rpc.mockClear();
        expect(await (await status()).json()).toMatchObject({ whatsapp_url: null });
        expect(rpc).not.toHaveBeenCalledWith('whatsapp_assistant_status', expect.anything());
    });

    test('the salon cannot be read: the chat is not known, and the page still learns whose conversation this is', async () => {
        createSupabaseAnonClient.mockImplementation(() => { throw new Error('database away'); });
        expect(await (await status()).json()).toEqual({ ok: true, enabled: null, viewer: clientChatViewerKey(CLIENT), guest_token: null, whatsapp_url: null, telegram_url: null, staff_chat: null });
    });

    test('off, exhausted, unknown slug or deployment off: enabled false and never an error; not known: null', async () => {
        rpcAnswers({ client_assistant_status: { data: { enabled: true, available: false } } });
        expect(await (await status()).json()).toMatchObject({ ok: true, enabled: false });
        // The page keeps the block it has drawn from its own data, the app its former answer (B-128, B-131); the builds of before read null as «no chat».
        rpcAnswers({ client_assistant_status: { error: { code: 'XX000', message: 'boom' } } });
        expect((await status()).status).toBe(200);
        expect(await (await status()).json()).toMatchObject({ ok: true, enabled: null });
        businessRows = [];
        expect(await (await status()).json()).toMatchObject({ enabled: false });
        expect(await (await status('bad slug!')).json()).toMatchObject({ enabled: false });
        process.env.ASSISTANT_ENABLED = 'false';
        rpc.mockClear();
        businessRows = [{ id: BIZ }];
        expect(await (await status()).json()).toMatchObject({ enabled: false });
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('POST /api/public/salons/[slug]/assistant/chat', () => {
    test('streams the answer, settles it, and the done event carries no counters', async () => {
        const response = await chat();
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/event-stream');
        const frames = await events(response);
        expect(frames.map((f) => f.event)).toEqual(['delta', 'done']);
        expect(frames[1]).toEqual({ event: 'done', data: {} });
        expect(rpc).toHaveBeenCalledWith('client_assistant_reserve_message', { p_biz: BIZ, p_client: CLIENT });
        expect(settleCall()).toMatchObject({ p_usage_id: USAGE, p_biz: BIZ, p_status: 'answered' });
        // The client tools and the client prompt; the business id is nowhere a model input.
        expect(sent[0].tools?.map((tool) => tool.name)).toEqual(['get_salon_info', 'list_services', 'list_masters', 'find_free_slots', 'my_bookings', 'propose_booking']);
        expect(JSON.stringify(sent[0].tools)).not.toContain('biz_id');
        expect(JSON.stringify(sent[0].system)).toContain('чат записи одного заведения');
        // The client chat's own model and bounds.
        expect(sent[0]).toMatchObject({ max_tokens: 8192, output_config: { effort: 'medium' }, model: 'claude-haiku-5-5' });
    });

    test('the card\'s button by its name on the screen, whatever the language of the answer; words in one alphabet (B-110)', async () => {
        const told = async (locale: string) => {
            sent.length = 0;
            await (await chat({ messages: [{ role: 'user', content: 'Эртеңкиге жазыңыз' }], locale })).text();
            return /button on the booking card reads («[^»]+»)/.exec(JSON.stringify(sent[0].messages))?.[1];
        };
        expect([await told('ru'), await told('ky'), await told('en')]).toEqual(['«Записаться»', '«Жазылуу»', '«Book»']);
        replies([{ text: ['Баскычты bas', 'канга чейин'] }]);
        expect(await events(await chat())).toEqual([{ event: 'delta', data: { text: 'Баскычты басканга чейин' } }, { event: 'done', data: {} }]);
    });

    test('a surely Kyrgyz message: the model is told its language on a Russian page; the price is in Cyrillic (B-112)', async () => {
        const told = async (content: string) => {
            sent.length = 0;
            await (await chat({ messages: [{ role: 'user', content: 'Биринчисине жазып коюңуз' }, { role: 'assistant', content: 'Даяр' }, { role: 'user', content }], locale: 'ru' })).text();
            return JSON.stringify(sent[0].messages).includes('Write the whole answer in Kyrgyz');
        };
        expect([await told('Рахмат! Мени жаздыңызбы?'), await told('Спасибо, а на завтра можно?')]).toEqual([true, false]);
        replies([{ text: ['Чач кыркуу: 60 мүнөт, 700 som'] }]);
        expect((await events(await chat()))[0]).toEqual({ event: 'delta', data: { text: 'Чач кыркуу: 60 мүнөт, 700 сом' } });
    });

    test('my_bookings: the own bookings go to the page as buttons and the model is told so', async () => {
        const row = { id: BOOKING, start_at: '2030-12-19T04:00:00+00:00', end_at: '2030-12-19T05:00:00+00:00', status: 'confirmed', service: { name_ru: 'Стрижка', name_ky: null, name_en: null } };
        resolveRequestAuthContext.mockResolvedValue({ user: { id: CLIENT }, supabase: { rpc: userRpc, from: jest.fn(() => query([row], [])) } });
        replies([{ tool: 'my_bookings' }, { text: ['У вас одна запись.'] }]);
        const frames = await events(await chat());
        expect(frames.find((f) => f.event === 'bookings')?.data).toEqual({ tz: 'Asia/Bishkek', items: [{ id: BOOKING, start: row.start_at }] });
        expect(JSON.stringify(sent[1].messages)).toContain('shows a button for each');
    });

    test('text of a turn that calls tools is never shown; tool_result frames carry the code only', async () => {
        const { logWarn } = jest.requireMock('@/lib/log');
        replies([
            { text: ['Смотрю, в каком филиале услуга…'], tool: 'list_services', input: { branch_id: 'not-a-uuid' } },
            { text: ['Думаю дальше…'], tool: 'list_services' },
            { text: ['Стрижка стоит 800 сом.'] },
        ]);
        const frames = await events(await chat());
        expect(frames.map((f) => f.event)).toEqual(['tool', 'tool_result', 'tool', 'tool_result', 'delta', 'done']);
        expect(frames[1]).toEqual({ event: 'tool_result', data: { name: 'list_services', ok: false, error: 'invalid_input' } });
        expect(frames[3]).toEqual({ event: 'tool_result', data: { name: 'list_services', ok: true } });
        expect(frames[4]).toEqual({ event: 'delta', data: { text: 'Стрижка стоит 800 сом.' } });
        expect(JSON.stringify(frames)).not.toContain('Смотрю');
        expect(JSON.stringify(frames)).not.toContain('not-a-uuid');
        expect(logWarn).toHaveBeenCalledWith('ClientAssistantTools', 'refused list_services invalid_input fields=branch_id');
    });

    test('CLIENT_ASSISTANT_MODEL picks the model; an invalid value falls back to the default', async () => {
        process.env.CLIENT_ASSISTANT_MODEL = 'claude-sonnet-5';
        await events(await chat());
        expect(sent[0]).toMatchObject({ model: 'claude-sonnet-5' });
        sent.length = 0;
        process.env.CLIENT_ASSISTANT_MODEL = 'bad model!';
        await events(await chat());
        expect(sent[0]).toMatchObject({ model: 'claude-haiku-5-5' });
    });

    test('at most 4 tool rounds: after the fourth the model must answer without tools', async () => {
        replies([
            { tool: 'list_services' }, { tool: 'list_services' }, { tool: 'list_services' }, { tool: 'list_services' },
            { text: ['Вот что есть.'] },
        ]);
        await events(await chat());
        expect(sent).toHaveLength(5);
        expect(sent[3]).toMatchObject({ tool_choice: { type: 'auto' } });
        expect(sent[4]).toMatchObject({ tool_choice: { type: 'none' } });
    });

    test('history: at most 8 earlier messages; a longer list or an oversized body is refused before the salon is read', async () => {
        const turns = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: `m${i}` }));
        expect((await chat({ messages: [...turns, { role: 'user', content: 'ещё' }] })).status).toBe(400);
        const big = await chatPOST(new Request('http://localhost/api/public/salons/test-2/assistant/chat', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(70_000) }] }),
        }), ctx({ slug: 'test-2' }));
        expect(big.status).toBe(413);
        expect(readPublicBusinessPage).not.toHaveBeenCalled();
        expect(rpc).not.toHaveBeenCalled();
        // 8 earlier messages of up to 2000 characters are accepted and cut to 1000.
        const eight = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: 'я'.repeat(1500) }));
        expect((await chat({ messages: [...eight, { role: 'user', content: 'ещё' }] })).status).toBe(200);
        const history = sent[0].messages.filter((m) => m.role !== 'system');
        expect(history).toHaveLength(9);
        expect((history[0].content as string).length).toBe(1000);
    });

    test('the per-client limiter runs before the salon is read', async () => {
        checkVerifiedUserRateLimits.mockResolvedValueOnce({ success: false, retryAfter: 30 });
        expect((await chat()).status).toBe(429);
        expect(readPublicBusinessPage).not.toHaveBeenCalled();
    });

    test('401 for a guest, 404 for an unknown salon, 503 when it cannot take bookings', async () => {
        resolveRequestAuthContext.mockResolvedValueOnce(new Response(null, { status: 401 }));
        expect((await chat()).status).toBe(401);
        readPublicBusinessPage.mockResolvedValueOnce(null);
        expect((await chat()).status).toBe(404);
        readPublicBusinessPage.mockResolvedValueOnce(salon({ bookable: false }));
        const response = await chat();
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ error: 'client_assistant_unavailable' });
        expect(stream).not.toHaveBeenCalled();
    });

    test('deployment gate off: 503 client_assistant_unavailable, nothing reserved', async () => {
        process.env.ASSISTANT_ENABLED = 'false';
        const response = await chat();
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({ error: 'client_assistant_unavailable' });
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each([
        ['client_busy', 'client_assistant_busy', 'ещё отвечает'],
        ['salon_busy', 'client_assistant_busy', 'занят'],
        ['client_month', 'client_assistant_month_limit', '30 сообщений'],
    ])('refused (%s): 429 %s with a friendly line, the model is not called', async (reason, error, text) => {
        rpcAnswers({ client_assistant_reserve_message: { data: { allowed: false, reason } } });
        const response = await chat();
        expect(response.status).toBe(429);
        const body = await response.json();
        expect(body).toMatchObject({ error });
        expect(body.message).toContain(text);
        expect(JSON.stringify(body)).not.toMatch(/quota|plan|cost/);
        expect(stream).not.toHaveBeenCalled();
    });

    test.each(['disabled', 'quota', 'cost_cap'])('refused (%s): one 503 without tariff words, the model is not called', async (reason) => {
        rpcAnswers({ client_assistant_reserve_message: { data: { allowed: false, reason } } });
        const response = await chat();
        expect(response.status).toBe(503);
        const body = await response.json();
        expect(body).toMatchObject({ error: 'client_assistant_unavailable' });
        expect(JSON.stringify(body)).not.toMatch(/quota|plan|cost/);
        expect(stream).not.toHaveBeenCalled();
    });

    test('per-client limits: a minute and a day across salons; 429 and 503 when the limiter is down', async () => {
        await chat();
        expect(checkVerifiedUserRateLimits).toHaveBeenCalledWith(expect.any(Request), '/api/public/salons/[slug]/assistant/chat', CLIENT, [
            { maxRequests: 5, windowMs: 60_000 },
            { maxRequests: 20, windowMs: 86_400_000 },
        ]);
        rpc.mockClear();
        checkVerifiedUserRateLimits.mockResolvedValueOnce({ success: false, retryAfter: 30 });
        const limited = await chat();
        expect(limited.status).toBe(429);
        expect(await limited.json()).toMatchObject({ error: 'client_assistant_rate_limited' });
        checkVerifiedUserRateLimits.mockResolvedValueOnce({ success: false, unavailable: true });
        expect((await chat()).status).toBe(503);
        expect(rpc).not.toHaveBeenCalledWith('client_assistant_reserve_message', expect.anything());
    });

    test('validation: the last message is the client\'s, at most 500 characters', async () => {
        expect((await chat({ messages: [{ role: 'assistant', content: 'x' }] })).status).toBe(400);
        const long = await chat({ messages: [{ role: 'user', content: 'а'.repeat(501) }] });
        expect(long.status).toBe(400);
        expect(await long.json()).toMatchObject({ details: { max: 500 } });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a model call failing before any text: an error event and the message settled as failed', async () => {
        replies([{ error: Object.assign(new Error('overloaded'), { status: 529 }) }]);
        const frames = await events(await chat());
        expect(frames.at(-1)).toMatchObject({ event: 'error', data: { code: 'client_assistant_failed' } });
        expect(settleCall()).toMatchObject({ p_status: 'failed' });
    });

    test('provider credits exhausted: unavailable for the client, not counted', async () => {
        replies([{ error: Object.assign(new Error('Your credit balance is too low to access the Anthropic API.'), { status: 400 }) }]);
        const frames = await events(await chat());
        expect(frames.at(-1)).toMatchObject({ event: 'error', data: { code: 'client_assistant_unavailable' } });
        expect(settleCall()).toMatchObject({ p_status: 'failed', p_error_code: 'provider_credit_exhausted' });
    });

    test('a tool input naming another business is refused by the strict schema', async () => {
        replies([{ tool: 'list_services', input: { biz_id: 'other-biz' } }, { text: ['Вот услуги.'] }]);
        await events(await chat());
        const toolResult = sent[1].messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []))
            .find((block: { type?: string }) => block.type === 'tool_result') as { content: string; is_error: boolean };
        expect(toolResult.is_error).toBe(true);
        expect(toolResult.content).toContain('invalid_input');
    });

    test('propose_booking streams a draft for the signed-in client of this salon', async () => {
        const start = new Date(Date.now() + 2 * 86_400_000);
        start.setUTCHours(6, 0, 0, 0);
        const startAt = start.toISOString().replace('.000Z', 'Z');
        userRpc.mockResolvedValue({ data: { slots: [{ staff_id: STAFF, branch_id: BRANCH, start_at: startAt, end_at: startAt }], next_cursor: null }, error: null });
        rpcAnswers({
            client_assistant_reserve_message: { data: { allowed: true, usage_id: USAGE } },
            client_assistant_settle_message: { data: true },
            client_assistant_create_booking_draft: { data: { id: DRAFT, expires_at: '2026-12-14T12:15:00Z' } },
        });
        replies([
            { tool: 'propose_booking', input: { service_ids: [SERVICE], staff_id: STAFF, branch_id: BRANCH, start_at: startAt } },
            { text: ['Подготовил запись, проверьте карточку и нажмите «Записаться».'] },
        ]);
        const frames = await events(await chat());
        const draft = frames.find((f) => f.event === 'draft');
        expect(draft).toMatchObject({ event: 'draft', data: { draft_id: DRAFT, summary: { staff_name: 'Азамат', client: { name: null, new: false } } } });
        const created = rpc.mock.calls.find(([name]) => name === 'client_assistant_create_booking_draft')?.[1];
        expect(created).toMatchObject({ p_biz: BIZ, p_client: CLIENT, p_payload: { kind: 'client', staff_id: STAFF, branch_id: BRANCH } });
        expect(userRpc).toHaveBeenCalledWith('get_free_slots_page_v1', expect.objectContaining({ p_biz_id: BIZ, p_branch_id: BRANCH, p_service_id: SERVICE }));
    });
});

describe('POST …/assistant/drafts/[id]/confirm and /cancel', () => {
    beforeEach(() => {
        rpcAnswers({
            client_assistant_status: { data: { enabled: true, available: true } },
            client_assistant_claim_booking_draft: {
                data: { outcome: 'claimed', payload: { v: 1, kind: 'client', branch_id: BRANCH, staff_id: STAFF, start_at: '2026-12-20T06:00:00Z', end_at: '2026-12-20T07:00:00Z', services: [{ service_id: SERVICE, duration_min: 60 }] } },
            },
            client_assistant_finish_booking_draft: { data: true },
            client_assistant_cancel_booking_draft: { data: { outcome: 'cancelled' } },
        });
        createSignedInQuickHold.mockResolvedValue({ bookingId: BOOKING });
    });

    test('books through the salon page command as the signed-in client, draft id = idempotency key', async () => {
        const response = await confirm(DRAFT, { 'X-Funnel-Session': 'sess-1' });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, booking_id: BOOKING, already_confirmed: false });
        expect(rpc).toHaveBeenCalledWith('client_assistant_claim_booking_draft', { p_id: DRAFT, p_biz: BIZ, p_client: CLIENT });
        const [req, deps, body] = createSignedInQuickHold.mock.calls[0];
        expect(req.headers.get('X-Funnel-Session')).toBe('sess-1');
        expect(deps).toEqual({ actorId: CLIENT, identity: { requestId: DRAFT } });
        expect(body).toEqual({ biz_id: BIZ, branch_id: BRANCH, service_id: SERVICE, staff_id: STAFF, start_at: '2026-12-20T06:00:00Z' });
        expect(rpc).toHaveBeenCalledWith('client_assistant_finish_booking_draft', { p_id: DRAFT, p_biz: BIZ, p_client: CLIENT, p_booking_id: BOOKING });
    });

    test('a client without a number: the draft waits, and the typed number goes with the next confirm', async () => {
        const typed = (body: unknown) => confirmPOST(new Request(`http://localhost/api/public/salons/test-2/assistant/drafts/${DRAFT}/confirm`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }), ctx({ slug: 'test-2', id: DRAFT }));
        createSignedInQuickHold.mockResolvedValueOnce(Response.json({ ok: false, error: 'client_phone_required', message: 'Укажите' }, { status: 400 }));
        // An installed app sends «{}».
        const refused = await typed({});
        expect(refused.status).toBe(400);
        expect(await refused.json()).toMatchObject({ error: 'client_phone_required' });
        expect(createSignedInQuickHold.mock.calls[0][2]).not.toHaveProperty('client_phone');
        expect(rpc).toHaveBeenCalledWith('client_assistant_finish_booking_draft', expect.objectContaining({ p_booking_id: null }));
        expect((await typed({ client_phone: '0555 12-34-56' })).status).toBe(200);
        expect(createSignedInQuickHold.mock.calls[1][2]).toMatchObject({ client_phone: '+996555123456', service_id: SERVICE });
        for (const client_phone of ['12', 5, '']) {
            const wrong = await typed({ client_phone });
            expect(wrong.status).toBe(400);
            expect(await wrong.json()).toMatchObject({ error: 'invalid_client_phone' });
        }
        expect(createSignedInQuickHold).toHaveBeenCalledTimes(2);
    });

    test('nobody was chosen: the command knows it, and the answer names the master who takes the client', async () => {
        rpcAnswers({
            client_assistant_status: { data: { enabled: true, available: true } },
            client_assistant_claim_booking_draft: {
                data: { outcome: 'claimed', payload: { v: 1, kind: 'client', branch_id: BRANCH, staff_id: STAFF, any_staff: true, start_at: '2026-12-20T06:00:00Z', end_at: '2026-12-20T07:00:00Z', services: [{ service_id: SERVICE, duration_min: 60 }] } },
            },
            client_assistant_finish_booking_draft: { data: true },
        });
        createSignedInQuickHold.mockResolvedValue({ bookingId: BOOKING, staffId: 'other' });
        const read: Array<[string, unknown[]]> = [];
        getServiceClient.mockReturnValue({ rpc, from: jest.fn(() => query([{ staff: { full_name: '  Бакыт   Осмонов ' } }], read)) });
        expect(await (await confirm()).json()).toEqual({ ok: true, booking_id: BOOKING, already_confirmed: false, staff_name: 'Бакыт Осмонов' });
        expect(read).toEqual(expect.arrayContaining([['eq', ['id', BOOKING]], ['eq', ['biz_id', BIZ]]]));
        expect(createSignedInQuickHold.mock.calls[0][2]).toMatchObject({ staff_id: STAFF, any_staff: true });
    });

    test('a second confirm answers the same booking without booking again', async () => {
        rpcAnswers({
            client_assistant_status: { data: { enabled: true, available: true } },
            client_assistant_claim_booking_draft: { data: { outcome: 'confirmed', booking_id: BOOKING } },
        });
        expect(await (await confirm()).json()).toEqual({ ok: true, booking_id: BOOKING, already_confirmed: true });
        expect(createSignedInQuickHold).not.toHaveBeenCalled();
    });

    test.each([
        ['not_found', 404, 'client_assistant_draft_not_found'],
        ['expired', 410, 'client_assistant_draft_expired'],
        ['cancelled', 409, 'client_assistant_draft_cancelled'],
        ['busy', 409, 'client_assistant_draft_busy'],
    ])('claim %s → %i', async (outcome, status, error) => {
        rpcAnswers({
            client_assistant_status: { data: { enabled: true, available: true } },
            client_assistant_claim_booking_draft: { data: { outcome } },
        });
        const response = await confirm();
        expect(response.status).toBe(status);
        expect(await response.json()).toMatchObject({ error });
        expect(createSignedInQuickHold).not.toHaveBeenCalled();
    });

    test('slot taken (409 booking_slot_unavailable): the draft is released, 409 client_assistant_slot_taken', async () => {
        createSignedInQuickHold.mockResolvedValue(Response.json({ ok: false, error: 'booking_slot_unavailable' }, { status: 409 }));
        const response = await confirm();
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: 'client_assistant_slot_taken' });
        expect(rpc).toHaveBeenCalledWith('client_assistant_finish_booking_draft', expect.objectContaining({ p_booking_id: null }));
    });

    test('a 503 that certainly rolled back (SQL error) releases the draft', async () => {
        const { isFinalBookingFailure } = jest.requireMock('@/lib/bookingRequestService');
        isFinalBookingFailure.mockReturnValueOnce(true);
        createSignedInQuickHold.mockResolvedValueOnce(Response.json({ ok: false, error: 'service_unavailable' }, { status: 503 }));
        expect((await confirm()).status).toBe(503);
        expect(rpc).toHaveBeenCalledWith('client_assistant_finish_booking_draft', expect.objectContaining({ p_booking_id: null }));
    });

    test('an unknown outcome (503) keeps the claim; other booking errors pass through', async () => {
        createSignedInQuickHold.mockResolvedValueOnce(Response.json({ ok: false, error: 'booking_outcome_unknown' }, { status: 503 }));
        expect((await confirm()).status).toBe(503);
        expect(rpc).not.toHaveBeenCalledWith('client_assistant_finish_booking_draft', expect.anything());
        createSignedInQuickHold.mockResolvedValueOnce(Response.json({ ok: false, error: 'booking_limit_reached', message: 'Лимит' }, { status: 429 }));
        const limited = await confirm();
        expect(limited.status).toBe(429);
        expect(await limited.json()).toMatchObject({ error: 'booking_limit_reached' });
    });

    test('guests, unknown salons, bad ids, a switched-off salon and the press limit', async () => {
        resolveRequestAuthContext.mockResolvedValueOnce(new Response(null, { status: 401 }));
        expect((await confirm()).status).toBe(401);
        businessRows = [];
        expect((await confirm()).status).toBe(404);
        businessRows = [{ id: BIZ }];
        expect((await confirm('not-a-uuid')).status).toBe(404);
        rpcAnswers({ client_assistant_status: { data: { enabled: false, available: false } } });
        const off = await confirm();
        expect(off.status).toBe(503);
        expect(await off.json()).toMatchObject({ error: 'client_assistant_unavailable' });
        checkVerifiedUserRateLimits.mockResolvedValueOnce({ success: false, retryAfter: 10 });
        expect((await confirm()).status).toBe(429);
        expect(createSignedInQuickHold).not.toHaveBeenCalled();
    });

    test('cancel: the client\'s own draft of this salon', async () => {
        const response = await cancel();
        expect(await response.json()).toEqual({ ok: true, status: 'cancelled' });
        expect(rpc).toHaveBeenCalledWith('client_assistant_cancel_booking_draft', { p_id: DRAFT, p_biz: BIZ, p_client: CLIENT });
        rpcAnswers({
            client_assistant_status: { data: { enabled: true, available: true } },
            client_assistant_cancel_booking_draft: { data: { outcome: 'confirmed', booking_id: BOOKING } },
        });
        const booked = await cancel();
        expect(booked.status).toBe(409);
        expect(await booked.json()).toMatchObject({ error: 'client_assistant_draft_confirmed', details: { booking_id: BOOKING } });
    });
});

describe('GET/POST /api/dashboard/client-assistant', () => {
    const settingsRequest = (headers: Record<string, string> = {}) => new Request('http://localhost/api/dashboard/client-assistant', { headers });
    const settingsRow = { enabled: true, available: true, used: 12, quota: 200, plan_code: 'studio', resets_at: '2026-12-31T18:00:00+00:00', exhausted_reason: null, required_plan: null };

    beforeEach(() => {
        getBizContextForManagers.mockResolvedValue({ userId: 'owner-1', bizId: BIZ, access: 'owner' });
        rpcAnswers({ client_assistant_settings: { data: settingsRow }, client_assistant_set_enabled: { data: { ...settingsRow, enabled: false } } });
    });

    test('the owner reads the toggle and the counter', async () => {
        const response = await settingsGET(settingsRequest());
        expect(await response.json()).toEqual({
            ok: true, deployment_enabled: true, ...settingsRow,
            whatsapp: { connected: false, enabled: false, in_plan: false, available: false, url: null },
            telegram: { connected: false, enabled: false, in_plan: false, available: false, url: null },
            staff: { enabled: false },
        });
        expect(rpc).toHaveBeenCalledWith('client_assistant_settings', { p_biz: BIZ, p_actor: 'owner-1' });
    });

    test('«Клиент может позвать сотрудника»: the switch goes to its own command; a refusal keeps the owner text', async () => {
        const post = () => settingsPOST(new Request('http://localhost/api/dashboard/client-assistant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ staff_enabled: true }) }));
        rpcAnswers({ client_assistant_settings: { data: settingsRow }, client_chat_set_enabled: { data: { enabled: true } }, client_chat_settings: { data: { enabled: true } } });
        expect(await (await post()).json()).toMatchObject({ ok: true, enabled: true, staff: { enabled: true } });
        expect(rpc).toHaveBeenCalledWith('client_chat_set_enabled', { p_biz: BIZ, p_actor: 'owner-1', p_enabled: true });
        expect(rpc).not.toHaveBeenCalledWith('client_assistant_set_enabled', expect.anything());
        rpcAnswers({ client_chat_set_enabled: { error: { code: '42501', message: 'CLIENT_ASSISTANT_FORBIDDEN' } } });
        expect((await post()).status).toBe(403);
    });

    test('not in the plan: the cheapest plan with the chat comes from the catalog; a malformed one is dropped', async () => {
        const studio = { code: 'studio', name_ru: 'Студия', name_ky: 'Студия', name_en: 'Studio' };
        rpcAnswers({ client_assistant_settings: { data: { ...settingsRow, quota: 0, available: false, plan_code: 'start', exhausted_reason: 'not_in_plan', required_plan: studio } } });
        expect(await (await settingsGET(settingsRequest())).json()).toMatchObject({ exhausted_reason: 'not_in_plan', required_plan: studio });
        rpcAnswers({ client_assistant_settings: { data: { ...settingsRow, exhausted_reason: 'not_in_plan', required_plan: { code: 'x' } } } });
        expect((await (await settingsGET(settingsRequest())).json()).required_plan).toBeNull();
        rpcAnswers({ client_assistant_settings: { data: { ...settingsRow, required_plan: { code: 'salon', name_ru: 'Салон' } } } });
        expect((await (await settingsGET(settingsRequest())).json()).required_plan).toEqual({ code: 'salon', name_ru: 'Салон', name_ky: 'Салон', name_en: 'Салон' });
    });

    test('the owner switches it off', async () => {
        const response = await settingsPOST(new Request('http://localhost/api/dashboard/client-assistant', { method: 'POST', body: JSON.stringify({ enabled: false }) }));
        expect(await response.json()).toMatchObject({ ok: true, enabled: false });
        expect(rpc).toHaveBeenCalledWith('client_assistant_set_enabled', { p_biz: BIZ, p_actor: 'owner-1', p_enabled: false });
    });

    test('a manager who is not the owner: 403; invalid body: 400; no session: 401', async () => {
        getBizContextForManagers.mockResolvedValueOnce({ userId: 'owner-1', bizId: BIZ, access: 'none' });
        expect((await settingsGET(settingsRequest())).status).toBe(403);
        expect((await settingsPOST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify({ enabled: 'yes' }) }))).status).toBe(400);
        getBizContextForManagers.mockRejectedValueOnce(new BizAccessError('NOT_AUTHENTICATED'));
        expect((await settingsGET(settingsRequest())).status).toBe(401);
        rpcAnswers({ client_assistant_settings: { error: { code: '42501', message: 'CLIENT_ASSISTANT_FORBIDDEN' } } });
        expect((await settingsGET(settingsRequest())).status).toBe(403);
    });

    test('«Запись через WhatsApp»: not connected until the deployment and the platform switch; then the owner turns it on', async () => {
        const post = (body: unknown) => settingsPOST(new Request('http://localhost/api/dashboard/client-assistant', { method: 'POST', body: JSON.stringify(body) }));
        const waRow = { global: true, enabled: false, approved: true, code: 'abc234', in_plan: true, available: false };
        rpcAnswers({ client_assistant_settings: { data: settingsRow }, whatsapp_assistant_settings: { data: waRow } });
        // The deployment is not configured: «WhatsApp ещё не подключён», turning on is refused before any write.
        expect((await (await settingsGET(settingsRequest())).json()).whatsapp).toMatchObject({ connected: false, url: null });
        const refused = await post({ whatsapp_enabled: true });
        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ error: 'whatsapp_not_connected' });
        expect(rpc).not.toHaveBeenCalledWith('whatsapp_assistant_set_enabled', expect.anything());

        Object.assign(process.env, WHATSAPP_ENV);
        // The platform switch is off: still not connected.
        rpcAnswers({ client_assistant_settings: { data: settingsRow }, whatsapp_assistant_settings: { data: { ...waRow, global: false } } });
        expect((await (await settingsGET(settingsRequest())).json()).whatsapp).toMatchObject({ connected: false });
        expect((await post({ whatsapp_enabled: true })).status).toBe(409);

        rpcAnswers({
            client_assistant_settings: { data: settingsRow },
            whatsapp_assistant_settings: { data: waRow },
            whatsapp_assistant_set_enabled: { data: { ...waRow, enabled: true, available: true } },
        });
        const on = await post({ whatsapp_enabled: true });
        expect(on.status).toBe(200);
        const body = await on.json();
        expect(body.whatsapp).toMatchObject({ connected: true, enabled: true, in_plan: true, available: true });
        expect(body.whatsapp.url).toMatch(/^https:\/\/wa\.me\/996555000111\?text=/);
        expect(rpc).toHaveBeenCalledWith('whatsapp_assistant_set_enabled', { p_biz: BIZ, p_actor: 'owner-1', p_enabled: true });

        // Not in the tariff: the database refuses, 409 with its own message; a non-owner: 403.
        rpcAnswers({ whatsapp_assistant_settings: { data: waRow }, whatsapp_assistant_set_enabled: { error: { code: 'P0001', message: 'WHATSAPP_ASSISTANT_NOT_IN_PLAN' } } });
        const notInPlan = await post({ whatsapp_enabled: true });
        expect(notInPlan.status).toBe(409);
        expect(await notInPlan.json()).toMatchObject({ error: 'whatsapp_not_in_plan' });
        rpcAnswers({ whatsapp_assistant_set_enabled: { error: { code: '42501', message: 'CLIENT_ASSISTANT_FORBIDDEN' } } });
        expect((await post({ whatsapp_enabled: false })).status).toBe(403);
        // Both keys at once or another key: 400.
        expect((await post({ enabled: true, whatsapp_enabled: true })).status).toBe(400);
    });

    test('«Запись через Telegram»: its own switch; a database without it leaves WhatsApp and the chat working', async () => {
        const post = (body: unknown) => settingsPOST(new Request('http://localhost/api/dashboard/client-assistant', { method: 'POST', body: JSON.stringify(body) }));
        const row = { global: true, enabled: false, approved: true, code: 'abc234', in_plan: true, available: false };
        rpcAnswers({ client_assistant_settings: { data: settingsRow }, whatsapp_assistant_settings: { data: row } });
        const refused = await post({ telegram_enabled: true });
        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ error: 'telegram_not_connected' });

        Object.assign(process.env, WHATSAPP_ENV, TELEGRAM_ENV);
        rpcAnswers({
            client_assistant_settings: { data: settingsRow }, whatsapp_assistant_settings: { data: row },
            whatsapp_assistant_set_enabled: { data: { ...row, enabled: true, available: true } },
        });
        const on = await (await post({ telegram_enabled: true })).json();
        expect(on.telegram).toEqual({ connected: true, enabled: true, in_plan: true, available: true, url: 'https://t.me/unit_test_bot?start=kb1_abc234_ru' });
        expect(on.whatsapp).toMatchObject({ enabled: false });
        expect(rpc).toHaveBeenCalledWith('whatsapp_assistant_set_enabled', { p_biz: BIZ, p_actor: 'owner-1', p_enabled: true, p_channel: 'telegram' });

        const real = rpc.getMockImplementation() as (...args: unknown[]) => unknown;
        rpc.mockImplementation((...args: unknown[]) => ((args[1] as { p_channel?: string } | undefined)?.p_channel
            ? Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) : real(...args)) as never);
        const old = await (await settingsGET(settingsRequest())).json();
        expect(old).toMatchObject({ ok: true, enabled: true, whatsapp: { connected: true }, telegram: null });
        expect((await post({ whatsapp_enabled: true })).status).toBe(200);
        expect((await post({ telegram_enabled: true })).status).toBe(503);
        expect((await post({ whatsapp_enabled: true, telegram_enabled: true })).status).toBe(400);
    });

    test('X-Kezek-Biz-Id of another business: 409 business_mismatch, nothing read or written', async () => {
        const OTHER = '00000000-0000-4000-8000-00000000b999';
        const read = await settingsGET(settingsRequest({ 'x-kezek-biz-id': OTHER }));
        expect(read.status).toBe(409);
        expect(await read.json()).toMatchObject({ ok: false, error: 'business_mismatch' });
        const write = await settingsPOST(new Request('http://localhost/api/dashboard/client-assistant', {
            method: 'POST', headers: { 'x-kezek-biz-id': OTHER }, body: JSON.stringify({ enabled: false }),
        }));
        expect(write.status).toBe(409);
        expect(rpc).not.toHaveBeenCalled();
        expect((await settingsGET(settingsRequest({ 'x-kezek-biz-id': BIZ }))).status).toBe(200);
    });
});

describe('a visitor without an account', () => {
    const TOKEN = 'ab'.repeat(32);
    const HASH = createHash('sha256').update(`kezek.clientChatGuest:${TOKEN}`, 'utf8').digest('hex');
    const post = (path: string, headers: Record<string, string> = { 'x-kezek-chat-guest': TOKEN }, body?: unknown) =>
        new Request(`http://localhost/api/public/salons/test-2/assistant/${path}`, { method: 'POST', headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const ask = (headers?: Record<string, string>) =>
        chatPOST(post('chat', headers, { messages: [{ role: 'user', content: 'Запишите на завтра' }], locale: 'ru' }), ctx({ slug: 'test-2' }));

    beforeEach(() => {
        resolveRequestAuthContext.mockImplementation(async () => new Response(null, { status: 401 }));
        resolveOptionalRequestUser.mockResolvedValue(null);
        rpcAnswers({
            client_assistant_status: { data: { enabled: true, available: true, guest: true } },
            client_assistant_reserve_guest_message: { data: { allowed: true, usage_id: USAGE } },
            client_assistant_settle_message: { data: true },
            client_assistant_cancel_guest_draft: { data: { outcome: 'cancelled' } },
            client_assistant_adopt_guest_draft: { data: true },
            client_assistant_claim_booking_draft: { data: { outcome: 'confirmed', booking_id: BOOKING } },
        });
    });

    test('the status gives a guest a key, a signed-in client none', async () => {
        const read = async () => (await statusGET(new Request('http://localhost/api/public/salons/test-2/assistant'), ctx({ slug: 'test-2' }))).json();
        const first = await read();
        expect(first.guest_token).toMatch(/^[0-9a-f]{64}$/);
        expect((await read()).guest_token).not.toBe(first.guest_token);
        resolveOptionalRequestUser.mockResolvedValue({ id: CLIENT });
        expect((await read()).guest_token).toBeNull();
    });

    test('chats under the hash of the key, limited by address; the model knows nobody is signed in', async () => {
        replies([{ tool: 'my_bookings' }, { text: ['Есть время завтра.'] }]);
        const response = await ask();
        expect(response.status).toBe(200);
        expect((await events(response)).map((f) => f.event)).toEqual(expect.arrayContaining(['delta', 'done']));
        expect(rpc).toHaveBeenCalledWith('client_assistant_reserve_guest_message', { p_biz: BIZ, p_guest_hash: HASH });
        expect(JSON.stringify(rpc.mock.calls)).not.toContain(TOKEN);
        expect(checkRateLimit).toHaveBeenCalledTimes(2);
        expect(checkVerifiedUserRateLimits).not.toHaveBeenCalled();
        expect(JSON.stringify(sent[0].messages)).toContain('not signed in to Kelchi');
        expect(JSON.stringify(sent[1].messages)).toContain('not_signed_in');
    });

    test('no key, a malformed key or a failed session check: sign in, as before', async () => {
        expect((await ask({})).status).toBe(401);
        expect((await ask({ 'x-kezek-chat-guest': 'short' })).status).toBe(401);
        resolveRequestAuthContext.mockImplementation(async () => new Response(null, { status: 503 }));
        expect((await ask()).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('limits: the address and the guests\' share of the salon', async () => {
        rpcAnswers({ client_assistant_reserve_guest_message: { data: { allowed: false, reason: 'guest_limit' } } });
        const full = await ask();
        expect([full.status, (await full.json()).error]).toEqual([429, 'client_assistant_guest_limit']);
        checkRateLimit.mockResolvedValue({ success: false, retryAfter: 30 });
        expect((await (await ask()).json()).error).toBe('client_assistant_rate_limited');
        expect(stream).not.toHaveBeenCalled();
    });

    test('cancels an own card, cannot book; after signing in the card is adopted, then booked', async () => {
        const params = ctx({ slug: 'test-2', id: DRAFT });
        expect((await cancelPOST(post(`drafts/${DRAFT}/cancel`), params)).status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('client_assistant_cancel_guest_draft', { p_id: DRAFT, p_biz: BIZ, p_guest_hash: HASH });
        expect((await confirmPOST(post(`drafts/${DRAFT}/confirm`), params)).status).toBe(401);
        expect(rpc).not.toHaveBeenCalledWith('client_assistant_claim_booking_draft', expect.anything());

        resolveRequestAuthContext.mockResolvedValue({ user: { id: CLIENT }, supabase: {} });
        const booked = await confirmPOST(post(`drafts/${DRAFT}/confirm`), params);
        expect(await booked.json()).toMatchObject({ booking_id: BOOKING });
        const names = rpc.mock.calls.map(([name]) => name);
        expect(names.indexOf('client_assistant_adopt_guest_draft')).toBeLessThan(names.indexOf('client_assistant_claim_booking_draft'));
        expect(rpc).toHaveBeenCalledWith('client_assistant_adopt_guest_draft', { p_id: DRAFT, p_biz: BIZ, p_client: CLIENT, p_guest_hash: HASH });
    });
});
