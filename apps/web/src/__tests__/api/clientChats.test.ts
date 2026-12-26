/**
 * «Позвать сотрудника» over HTTP (docs/assistant/ASSISTANT.md §v7): the actor is always the session, the business the slug, each
 * refusal of the database becomes its answer, a message tells the other side, and nothing is read without a session.
 */
import { NextResponse } from 'next/server';

jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAnonClient: jest.fn() }));
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({ checkMemoryRateLimits: jest.fn(), checkVerifiedUserRateLimits: jest.fn() }));
jest.mock('@/lib/notifications/clientChatNotices', () => ({ scheduleClientChatNotices: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { POST as close } from '@/app/api/client-chats/[id]/close/route';
import { POST as reply } from '@/app/api/client-chats/[id]/messages/route';
import { GET as thread } from '@/app/api/client-chats/[id]/route';
import { GET as inbox } from '@/app/api/client-chats/route';
import { POST as ownClose } from '@/app/api/public/salons/[slug]/assistant/staff/close/route';
import { POST as ownMessage } from '@/app/api/public/salons/[slug]/assistant/staff/messages/route';
import { GET as own, POST as start } from '@/app/api/public/salons/[slug]/assistant/staff/route';
import { scheduleClientChatNotices } from '@/lib/notifications/clientChatNotices';
import { checkMemoryRateLimits, checkVerifiedUserRateLimits } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

const BIZ = '00000000-0000-4000-8000-00000000b122';
const THREAD = '00000000-0000-4000-8000-0000000000f1';
const USER = '00000000-0000-4000-8000-0000000000e1';
const data = { id: THREAD, status: 'open', messages: [] };
const rpc = jest.fn();
let business: { id: string } | null;

beforeEach(() => {
    jest.clearAllMocks();
    business = { id: BIZ };
    rpc.mockResolvedValue({ data, error: null });
    jest.mocked(getServiceClient).mockReturnValue({ rpc } as never);
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: USER } } as never);
    jest.mocked(checkVerifiedUserRateLimits).mockResolvedValue({ success: true } as never);
    jest.mocked(checkMemoryRateLimits).mockReturnValue({ success: true } as never);
    const query: Record<string, unknown> = { maybeSingle: async () => ({ data: business, error: null }) };
    for (const method of ['from', 'select', 'eq', 'limit']) query[method] = () => query;
    jest.mocked(createSupabaseAnonClient).mockReturnValue(query as never);
});

const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) });
const get = (path = '') => new Request(`http://localhost/api${path}`);
const post = (body: unknown = {}) => new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) });
const salon = ctx({ slug: 'test-2' });
const one = ctx({ id: THREAD });

const ROUTES: Array<[string, () => Promise<Response>, string, object, boolean]> = [
    ['own', () => own(get(), salon), 'client_chat_read_own', { p_biz: BIZ, p_client: USER }, false],
    ['start', () => start(post({ text: ' Помогите ', history: [{ role: 'user', content: 'Цена?' }] }), salon), 'client_chat_start',
        { p_biz: BIZ, p_client: USER, p_text: 'Помогите', p_history: [{ role: 'user', content: 'Цена?' }] }, true],
    ['message', () => ownMessage(post({ text: 'Алло' }), salon), 'client_chat_client_send', { p_biz: BIZ, p_client: USER, p_text: 'Алло' }, true],
    ['leave', () => ownClose(post(), salon), 'client_chat_client_close', { p_biz: BIZ, p_client: USER }, false],
    ['inbox', () => inbox(get(`?biz=${BIZ}`)), 'client_chat_inbox', { p_actor: USER, p_biz: BIZ }, false],
    ['thread', () => thread(get(), one), 'client_chat_read', { p_actor: USER, p_thread: THREAD }, false],
    ['reply', () => reply(post({ text: 'Да' }), one), 'client_chat_staff_send', { p_actor: USER, p_thread: THREAD, p_text: 'Да' }, true],
    ['finish', () => close(post(), one), 'client_chat_staff_close', { p_actor: USER, p_thread: THREAD }, true],
];

describe.each(ROUTES)('%s', (_name, run, command, args, tellsTeam) => {
    test('runs its command as the session', async () => {
        const response = await run();
        expect(response.status).toBe(200);
        expect(rpc.mock.calls).toEqual([[command, args]]);
        expect(scheduleClientChatNotices).toHaveBeenCalledTimes(tellsTeam ? 1 : 0);
    });

    test('without a session nothing is read', async () => {
        jest.mocked(resolveRequestAuthContext).mockResolvedValue(NextResponse.json({}, { status: 401 }) as never);
        expect((await run()).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each([
        ['CLIENT_CHAT_FORBIDDEN', 403], ['CLIENT_CHAT_NOT_FOUND', 404], ['CLIENT_CHAT_DISABLED', 409], ['CLIENT_CHAT_CLOSED', 409],
        ['CLIENT_CHAT_LIMIT', 429], ['CLIENT_CHAT_ARGUMENT_INVALID', 400], ['connection lost', 503],
    ])('%s answers %d', async (message, status) => {
        rpc.mockResolvedValue({ data: null, error: { message } });
        expect((await run()).status).toBe(status);
        expect(scheduleClientChatNotices).not.toHaveBeenCalled();
    });

    test('too often: 429 before the database', async () => {
        jest.mocked(checkVerifiedUserRateLimits).mockResolvedValue({ success: false, retryAfter: 7 } as never);
        jest.mocked(checkMemoryRateLimits).mockReturnValue({ success: false, retryAfter: 7 } as never);
        const response = await run();
        expect([response.status, (await response.json()).details]).toEqual([429, { retryAfter: 7 }]);
        expect(rpc).not.toHaveBeenCalled();
    });
});

test('a deleted name is not shown as a name', async () => {
    rpc.mockResolvedValue({ data: { ...data, client_name: 'Anonymized' }, error: null });
    expect((await (await thread(get(), one)).json()).thread.client_name).toBeNull();
    rpc.mockResolvedValue({ data: { enabled: true, waiting: 0, threads: [{ id: THREAD, client_name: 'Anonymized' }, { id: BIZ, client_name: 'Айша' }] }, error: null });
    const { threads } = await (await inbox(get(`?biz=${BIZ}`))).json();
    expect(threads.map((row: { client_name: string | null }) => row.client_name)).toEqual([null, 'Айша']);
});

test('what an open page asks by itself spends no commands of the shared limiter', async () => {
    for (const read of [() => own(get(), salon), () => inbox(get(`?biz=${BIZ}`)), () => thread(get(), one)]) expect((await read()).status).toBe(200);
    expect(checkVerifiedUserRateLimits).not.toHaveBeenCalled();
    expect(checkMemoryRateLimits).toHaveBeenCalledTimes(3);
    await reply(post({ text: 'Да' }), one);
    expect(checkVerifiedUserRateLimits).toHaveBeenCalledTimes(1);
});

test('the real limiter takes the names of the budgets', async () => {
    const real = jest.requireActual('@/lib/rateLimit');
    jest.mocked(checkVerifiedUserRateLimits).mockImplementation(real.checkVerifiedUserRateLimits);
    jest.mocked(checkMemoryRateLimits).mockImplementation(real.checkMemoryRateLimits);
    expect((await own(get(), salon)).status).toBe(200);
    expect((await reply(post({ text: 'Да' }), one)).status).toBe(200);
});

test('bad input never reaches the database', async () => {
    expect((await start(post({ text: ' ' }), salon)).status).toBe(400);
    expect((await reply(post({ text: 'x'.repeat(1001) }), one)).status).toBe(400);
    expect((await ownMessage(post({ text: 'x', client_id: USER }), salon)).status).toBe(400);
    expect((await inbox(get('?biz=1'))).status).toBe(400);
    expect((await thread(get(), ctx({ id: 'x' }))).status).toBe(404);
    expect((await own(get(), ctx({ slug: '../x' }))).status).toBe(404);
    business = null;
    expect((await own(get(), salon)).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
});

test('no conversation yet is null', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await (await own(get(), salon)).json()).toEqual({ ok: true, thread: null });
});
