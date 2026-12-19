import { GET, POST } from '@/app/admin/api/telegram/webhook/route';
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';

jest.mock('@/lib/adminHttpAccess', () => ({ requireCurrentSuperAdmin: jest.fn() }));
jest.mock('@/lib/log', () => ({ ...jest.requireActual('@/lib/log'), logError: jest.fn() }));

const access = requireCurrentSuperAdmin as jest.Mock;
const env = process.env;
const originalFetch = global.fetch;
const URL_NOW = 'https://kezek.vercel.app/api/webhooks/telegram';
let calls: Array<{ method: string; body: Record<string, unknown> }>;

function telegram(infos: Array<Record<string, unknown>>) {
    calls = [];
    global.fetch = jest.fn(async (url: string, init: RequestInit) => {
        const method = url.split('/').pop()!;
        calls.push({ method, body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ ok: true, result: method === 'setWebhook' ? true : infos.shift() }));
    }) as unknown as typeof fetch;
}

beforeEach(() => {
    process.env = { ...env, TELEGRAM_BOT_TOKEN: '1:test', TELEGRAM_WEBHOOK_SECRET: 'hook_secret', NEXT_PUBLIC_SITE_ORIGIN: 'https://kezek.vercel.app' };
    access.mockResolvedValue({ ok: true, user: { id: 'admin' } });
});
afterEach(() => { process.env = env; global.fetch = originalFetch; });

test('a webhook on another address is reported as not connected, without the secret', async () => {
    telegram([{ url: 'https://old.example/api/webhooks/telegram', pending_update_count: 2, last_error_message: 'Connection refused' }]);
    const text = await (await GET()).text();
    expect(JSON.parse(text).data).toEqual({ connected: false, current_host: 'old.example', expected_host: 'kezek.vercel.app', pending: 2, last_error: 'Connection refused' });
    expect(text).not.toMatch(/hook_secret|1:test/);
});

test('connect points the bot at this site and reads the state back', async () => {
    telegram([{ url: URL_NOW, allowed_updates: ['message', 'callback_query'] }]);
    const body = await (await POST()).json();
    expect(calls[0]).toEqual({ method: 'setWebhook', body: { url: URL_NOW, secret_token: 'hook_secret', allowed_updates: ['message', 'callback_query'] } });
    expect(body.data.connected).toBe(true);
});

test('the right address without messages is not connected', async () => {
    telegram([{ url: URL_NOW, allowed_updates: ['callback_query'] }]);
    expect((await (await GET()).json()).data.connected).toBe(false);
});

test('only a super admin, and only with a configured bot', async () => {
    telegram([]);
    access.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await POST()).status).toBe(403);
    process.env.TELEGRAM_WEBHOOK_SECRET = '';
    expect((await POST()).status).toBe(503);
    expect(calls).toHaveLength(0);
});

test('a Telegram failure is a 502', async () => {
    global.fetch = jest.fn(async () => { throw new Error('timeout'); }) as unknown as typeof fetch;
    expect((await GET()).status).toBe(502);
});
