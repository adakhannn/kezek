/**
 * «Итоги недели» routes (docs/api/BUSINESS_WORKFLOWS.md, docs/digest/WEEKLY_DIGEST.md):
 *   GET/PUT /api/dashboard/weekly-digest, POST /api/weekly-digest/unsubscribe/[token], GET /api/cron/weekly-digest.
 */
import { digestData } from '../../lib/weeklyDigest/fixtures';

import { GET as cronGET } from '@/app/api/cron/weekly-digest/route';
import { GET, PUT } from '@/app/api/dashboard/weekly-digest/route';
import { POST as unsubscribePOST } from '@/app/api/weekly-digest/unsubscribe/[token]/route';
import { BizAccessError } from '@/lib/authDiagnostics';

jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/staffApplicationApprovalService', () => ({ isBusinessOwner: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    RateLimitConfigs: { normal: {}, read: {} },
}));
jest.mock('@/lib/cronExecutionTracking', () => ({ trackCronExecution: jest.fn((_job: string, action: () => Promise<Response>) => action()) }));
jest.mock('@/lib/weeklyDigest/weeklyDigestService', () => ({
    ...jest.requireActual('@/lib/weeklyDigest/weeklyDigestService'),
    runWeeklyDigest: jest.fn(),
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { getBizContextForManagers } = jest.requireMock('@/lib/authBiz');
const { getServiceClient } = jest.requireMock('@/lib/supabaseService');
const { isBusinessOwner } = jest.requireMock('@/lib/staffApplicationApprovalService');
const { runWeeklyDigest } = jest.requireMock('@/lib/weeklyDigest/weeklyDigestService');

const BIZ = '00000000-0000-4000-8000-00000000b001';
const TOKEN = 'A'.repeat(43);
const rpc = jest.fn();
const latest = { email_enabled: true, push_enabled: true, digest: { id: 'd1', week_start: '2026-12-07', created_at: '2026-12-14T02:05:00Z', data: digestData, advice: 'Совет.' } };
const request = (init: RequestInit & { headers?: Record<string, string> } = {}) => new Request('http://localhost/api/dashboard/weekly-digest', init);

function answers(map: Record<string, { data?: unknown; error?: unknown }>) {
    rpc.mockImplementation(async (name: string) => ({ data: map[name]?.data ?? null, error: map[name]?.error ?? null }));
}

beforeEach(() => {
    jest.clearAllMocks();
    getServiceClient.mockReturnValue({ rpc });
    getBizContextForManagers.mockResolvedValue({ supabase: { rpc: jest.fn(async () => ({ data: false, error: null })) }, userId: 'owner-1', bizId: BIZ });
    isBusinessOwner.mockResolvedValue(true);
    answers({ weekly_digest_latest: { data: latest }, weekly_digest_set_channels: { data: { email_enabled: false, push_enabled: true } }, weekly_digest_unsubscribe: { data: { found: true, business_name: 'Barber X', email_enabled: false } } });
});

describe('GET/PUT /api/dashboard/weekly-digest', () => {
    test('GET: the latest digest with its week end, the setting and can_edit', async () => {
        const response = await GET(request());
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('weekly_digest_latest', { p_biz: BIZ, p_actor: 'owner-1' });
        expect(jest.requireMock('@/lib/rateLimit').withRateLimit).toHaveBeenCalledWith(expect.any(Request), expect.anything(), expect.any(Function), '/api/dashboard/weekly-digest');
        expect(await response.json()).toEqual({
            ok: true, email_enabled: true, push_enabled: true, can_edit: true,
            digest: { ...digestData, id: 'd1', week_start: '2026-12-07', week_end: '2026-12-13', created_at: '2026-12-14T02:05:00Z', advice: 'Совет.' },
        });
    });

    test('GET for a manager: read-only; no digest yet reads null', async () => {
        isBusinessOwner.mockResolvedValue(false);
        answers({ weekly_digest_latest: { data: { email_enabled: false, push_enabled: false, digest: null } } });
        expect(await (await GET(request())).json()).toEqual({ ok: true, email_enabled: false, push_enabled: false, can_edit: false, digest: null });
    });

    test('PUT by the owner saves and answers like GET', async () => {
        const response = await PUT(request({ method: 'PUT', body: JSON.stringify({ email_enabled: false }) }));
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('weekly_digest_set_channels', { p_biz: BIZ, p_actor: 'owner-1', p_email: false, p_push: undefined });
        // «Итоги недели в приложении»: the push alone, the e-mail left as it is.
        expect((await PUT(request({ method: 'PUT', body: JSON.stringify({ push_enabled: false }) }))).status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('weekly_digest_set_channels', { p_biz: BIZ, p_actor: 'owner-1', p_email: undefined, p_push: false });
        expect(await response.json()).toMatchObject({ ok: true, can_edit: true });
    });

    test('PUT: a manager gets 403, a bad body 400; nothing is written', async () => {
        isBusinessOwner.mockResolvedValue(false);
        const forbidden = await PUT(request({ method: 'PUT', body: JSON.stringify({ email_enabled: false }) }));
        expect(forbidden.status).toBe(403);
        expect(await forbidden.json()).toMatchObject({ ok: false, error: 'forbidden' });
        isBusinessOwner.mockResolvedValue(true);
        for (const body of ['{"email_enabled":"no"}', '{"email_enabled":true,"x":1}', '{}', '{"push_enabled":null}', 'nope']) {
            expect((await PUT(request({ method: 'PUT', body }))).status).toBe(400);
        }
        expect(rpc).not.toHaveBeenCalledWith('weekly_digest_set_channels', expect.anything());
    });

    test('a platform admin may switch it; the database refusal is a 403', async () => {
        isBusinessOwner.mockResolvedValue(false);
        getBizContextForManagers.mockResolvedValue({ supabase: { rpc: jest.fn(async () => ({ data: true, error: null })) }, userId: 'admin-1', bizId: BIZ });
        expect((await PUT(request({ method: 'PUT', body: '{"email_enabled":true}' }))).status).toBe(200);
        answers({ weekly_digest_set_channels: { error: { code: '42501', message: 'WEEKLY_DIGEST_FORBIDDEN' } } });
        expect((await PUT(request({ method: 'PUT', body: '{"email_enabled":true}' }))).status).toBe(403);
    });

    test('401 signed out, 409 another business header, 503 database unavailable', async () => {
        getBizContextForManagers.mockRejectedValueOnce(new BizAccessError('NOT_AUTHENTICATED'));
        expect((await GET(request())).status).toBe(401);
        const mismatch = await GET(request({ headers: { 'x-kezek-biz-id': '00000000-0000-4000-8000-00000000b999' } }));
        expect(mismatch.status).toBe(409);
        const write = await PUT(request({ method: 'PUT', body: '{"email_enabled":false}', headers: { 'x-kezek-biz-id': '00000000-0000-4000-8000-00000000b999' } }));
        expect(write.status).toBe(409);
        expect(rpc.mock.calls.some(([name]) => name === 'weekly_digest_set_channels')).toBe(false);
        answers({ weekly_digest_latest: { error: { code: 'PGRST202', message: 'not found' } } });
        const unavailable = await GET(request());
        expect(unavailable.status).toBe(503);
        expect(JSON.stringify(await unavailable.json())).not.toContain('PGRST202');
    });
});

describe('POST /api/weekly-digest/unsubscribe/[token]', () => {
    const post = (token: string) => unsubscribePOST(new Request(`http://localhost/api/weekly-digest/unsubscribe/${token}`, { method: 'POST' }), { params: Promise.resolve({ token }) });

    test('turns the setting off by the token hash', async () => {
        const response = await post(TOKEN);
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('weekly_digest_unsubscribe', { p_token_hash: expect.stringMatching(/^[0-9a-f]{64}$/), p_apply: true });
        expect(await response.json()).toEqual({ ok: true, email_enabled: false, business_name: 'Barber X' });
    });

    test('RFC 8058 one-click: a form-encoded POST from a mail client answers 2xx', async () => {
        const response = await unsubscribePOST(new Request(`http://localhost/api/weekly-digest/unsubscribe/${TOKEN}`, {
            method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click',
        }), { params: Promise.resolve({ token: TOKEN }) });
        expect(response.status).toBeGreaterThanOrEqual(200);
        expect(response.status).toBeLessThan(300);
        expect(rpc).toHaveBeenCalledWith('weekly_digest_unsubscribe', expect.objectContaining({ p_apply: true }));
    });

    test('a malformed token never reaches the database; an unknown one is 404', async () => {
        expect((await post('short')).status).toBe(404);
        expect(rpc).not.toHaveBeenCalled();
        answers({ weekly_digest_unsubscribe: { data: { found: false } } });
        expect((await post(TOKEN)).status).toBe(404);
    });
});

describe('GET /api/cron/weekly-digest', () => {
    const OLD_SECRET = process.env.CRON_SECRET;
    beforeAll(() => { process.env.CRON_SECRET = 'cron-test-secret'; });
    afterAll(() => { process.env.CRON_SECRET = OLD_SECRET; });
    const cron = (auth?: string) => cronGET(new Request('http://localhost/api/cron/weekly-digest', { headers: auth ? { authorization: auth } : {} }));

    test('needs the cron secret', async () => {
        expect((await cron()).status).toBe(401);
        expect(runWeeklyDigest).not.toHaveBeenCalled();
    });

    test('runs the worker and reports its counts; errors make it a 500', async () => {
        runWeeklyDigest.mockResolvedValue({ claimed: 1, built: 1, errors: 0 });
        const ok = await cron('Bearer cron-test-secret');
        expect(ok.status).toBe(200);
        expect(await ok.json()).toMatchObject({ ok: true, data: { claimed: 1, built: 1 } });
        runWeeklyDigest.mockResolvedValue({ claimed: 1, errors: 1 });
        expect((await cron('Bearer cron-test-secret')).status).toBe(500);
    });
});
