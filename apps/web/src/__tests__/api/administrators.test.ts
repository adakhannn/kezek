/** Who becomes an administrator (docs/ADMINISTRATOR.md): the owner's routes, the one-time link, leaving. */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/authBiz', () => {
    class BizAccessError extends Error { constructor(readonly code: string) { super(code); } }
    class StaffSelectionRequiredError extends Error {}
    return { getBizContextForManagers: jest.fn(), BizAccessError, StaffSelectionRequiredError };
});
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    checkRateLimit: jest.fn(async () => ({ success: true })), rateLimitDeniedResponse: jest.fn(), RateLimitConfigs: { normal: {} },
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { createHash } from 'node:crypto';

import { NextResponse } from 'next/server';

import { POST as accept } from '@/app/api/administrator/invitation/accept/route';
import { POST as preview } from '@/app/api/administrator/invitation/preview/route';
import { POST as leave } from '@/app/api/administrator/leave/route';
import { DELETE as remove, PATCH as change } from '@/app/api/dashboard/administrators/[userId]/route';
import { DELETE as revoke } from '@/app/api/dashboard/administrators/invitations/[id]/route';
import { POST as invite } from '@/app/api/dashboard/administrators/invitations/route';
import { GET as list } from '@/app/api/dashboard/administrators/route';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

const [BRANCH, PERSON, INVITATION, BIZ] = [1, 2, 3, 4].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const TOKEN = 'a'.repeat(43);
const rpc = jest.fn();
const request = (body: unknown = {}, method = 'POST') => new Request('http://localhost/api', { method, ...(method === 'DELETE' ? {} : { body: JSON.stringify(body) }) });
const params = (value: object) => ({ params: Promise.resolve(value) });
const refused = (message: string, code = 'P0002') => rpc.mockResolvedValueOnce({ data: null, error: { message, code, details: null, hint: null } });

beforeEach(() => {
    jest.clearAllMocks();
    rpc.mockResolvedValue({ data: true, error: null });
    jest.mocked(getServiceClient).mockReturnValue({ rpc } as never);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ bizId: 'biz-1', userId: 'owner' } as never);
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: 'person' } } as never);
});

const OWNER: Array<[name: string, run: () => Promise<Response>, command: string]> = [
    ['list', () => list(), 'business_administrators'],
    ['invite', () => invite(request({ all_branches: true })), 'create_administrator_invitation'],
    ['revoke', () => revoke(request({}, 'DELETE'), params({ id: INVITATION })), 'cancel_administrator_invitation'],
    ['change', () => change(request({ all_branches: false, branch_ids: [BRANCH] }, 'PATCH'), params({ userId: PERSON })), 'set_business_administrator'],
    ['remove', () => remove(request({}, 'DELETE'), params({ userId: PERSON })), 'remove_business_administrator'],
];
test.each(OWNER)('%s: the person of the session in the business of the cabinet; the database refuses everybody but the owner', async (_name, run, command) => {
    rpc.mockResolvedValueOnce({ data: { id: INVITATION, expires_at: '2026-12-24T00:00:00Z' }, error: null });
    expect((await run()).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(command, expect.objectContaining({ p_biz: 'biz-1', p_actor: 'owner' }));
    jest.mocked(getBizContextForManagers).mockResolvedValueOnce({ bizId: 'biz-1', userId: 'manager' } as never);
    refused('ADMINISTRATOR_FORBIDDEN', '42501');
    const response = await run();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ ok: false, error: 'forbidden' });
});

test('the link carries the token after «#»; the database gets its hash, and each link is new', async () => {
    rpc.mockResolvedValue({ data: { id: INVITATION, expires_at: '2026-12-24T00:00:00Z' }, error: null });
    const links: string[] = [];
    for (let i = 0; i < 2; i += 1) links.push((await (await invite(request({ all_branches: false, branch_ids: [BRANCH], user_id: PERSON }))).json()).data.link);
    expect(new Set(links).size).toBe(2);
    const url = new URL(links[0]);
    expect([url.pathname, url.search]).toEqual(['/administrator/invite', '']);
    const token = url.hash.slice(1);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(rpc.mock.calls[0][1]).toEqual({
        p_biz: 'biz-1', p_actor: 'owner', p_token_hash: createHash('sha256').update(token).digest('hex'), p_all_branches: false, p_branch_ids: [BRANCH], p_target: PERSON,
    });
    expect(JSON.stringify([rpc.mock.calls, jest.mocked(logError).mock.calls])).not.toContain(token);
});

test('a body names branches and a person, not a business or an owner', async () => {
    for (const body of [{ all_branches: true, biz_id: BIZ }, { all_branches: true, can_cash: true }, { branch_ids: [BRANCH] }, { all_branches: false, branch_ids: ['x'] }]) {
        expect((await invite(request(body))).status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
});

describe('the invited person', () => {
    test.each([
        ['ADMINISTRATOR_LINK_INVALID', 404, 'link_invalid'], ['ADMINISTRATOR_LINK_EXPIRED', 409, 'link_expired'], ['ADMINISTRATOR_LINK_USED', 409, 'link_used'],
        ['ADMINISTRATOR_LINK_CANCELLED', 409, 'link_cancelled'], ['ADMINISTRATOR_LINK_FOREIGN', 403, 'link_foreign'], ['ADMINISTRATOR_ALREADY_MANAGES', 409, 'administrator_already_manages'],
        ['ADMINISTRATOR_ACCOUNT_CLOSING', 409, 'account_closing'], ['ADMINISTRATOR_LINK_DISMISSED', 403, 'link_dismissed'],
    ])('%s', async (message, status, error) => {
        for (const route of [preview, accept]) {
            refused(message);
            const response = await route(request({ token: TOKEN }));
            expect(response.status).toBe(status);
            expect(await response.json()).toMatchObject({ ok: false, error, message: expect.any(String) });
        }
    });

    test('accepting sends the hash and the account; a second press is the same answer', async () => {
        for (const already of [false, true]) {
            rpc.mockResolvedValueOnce({ data: { already, business_name: 'Салон' }, error: null });
            const response = await accept(request({ token: TOKEN }));
            expect([response.status, await response.json()]).toEqual([200, { ok: true, data: { already, business_name: 'Салон' } }]);
        }
        expect(rpc).toHaveBeenCalledWith('accept_administrator_invitation', { p_token_hash: createHash('sha256').update(TOKEN).digest('hex'), p_actor: 'person' });
    });

    test('something that is not a token does not reach the database', async () => {
        for (const token of ['', 'short', `${TOKEN}'`, 'x'.repeat(201)]) expect((await accept(request({ token }))).status).toBeGreaterThanOrEqual(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('no account, nothing', async () => {
        jest.mocked(resolveRequestAuthContext).mockImplementation(async () => NextResponse.json({ ok: false }, { status: 401 }) as never);
        for (const run of [() => preview(request({ token: TOKEN })), () => accept(request({ token: TOKEN })), () => leave(request({ biz_id: BIZ }))]) expect((await run()).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });
});

test('a person leaves for themself only', async () => {
    expect((await leave(request({ biz_id: BIZ, user_id: PERSON }))).status).toBe(400);
    expect((await leave(request({ biz_id: BIZ }))).status).toBe(200);
    expect(rpc.mock.calls).toEqual([['remove_business_administrator', { p_biz: BIZ, p_actor: 'person', p_user: 'person' }]]);
});

test('an unknown failure of the database is not told', async () => {
    refused('null value in column "biz_id"', 'XX000');
    const response = await accept(request({ token: TOKEN }));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('biz_id');
    refused('canceling statement due to lock timeout', '55P03');
    expect((await accept(request({ token: TOKEN }))).status).toBe(503);
});
