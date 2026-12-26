/** The link by which a master takes their card (docs/api/STAFF_AND_FINANCE.md): the owner makes it, the master opens and accepts it. */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    checkRateLimit: jest.fn(async () => ({ success: true })),
    rateLimitDeniedResponse: jest.fn(() => new Response('{}', { status: 429 })),
    RateLimitConfigs: { normal: {} },
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { createHash } from 'node:crypto';

import { NextResponse } from 'next/server';

import { createTableMock, expectBusinessScoped } from '../testHelpers';

import { POST as create } from '@/app/api/staff/[id]/invitation/link/route';
import { POST as accept } from '@/app/api/staff-invitations/link/accept/route';
import { POST as preview } from '@/app/api/staff-invitations/link/preview/route';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { checkRateLimit } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { readLiveStaffLinks } from '@/lib/staffInvitationLink';
import { getServiceClient } from '@/lib/supabaseService';

const [CARD, BIZ] = [1, 2].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const TOKEN = 'a'.repeat(43);
const OFFER = { accepted: false, business_name: 'Салон', branch_name: 'Центр', staff_name: 'Айгуль' };
const rpc = jest.fn();
const request = (body: unknown = {}) => new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) });
const make = (id = CARD) => create(request(), { params: Promise.resolve({ id }) });
const refused = (message: string, code = 'PT409') => rpc.mockResolvedValueOnce({ data: null, error: { message, code, details: null, hint: null } });

beforeEach(() => {
    jest.clearAllMocks();
    rpc.mockResolvedValue({ data: { expires_at: '2027-01-02T00:00:00Z' }, error: null });
    jest.mocked(getServiceClient).mockReturnValue({ rpc } as never);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ bizId: BIZ, userId: 'owner' } as never);
    jest.mocked(resolveRequestAuthContext).mockResolvedValue({ user: { id: 'person' } } as never);
});

describe('the business', () => {
    test('the link carries the token after «#»; the database gets its hash, and each link is new', async () => {
        const links: string[] = [];
        for (let i = 0; i < 2; i += 1) {
            const { data } = await (await make()).json();
            expect(data.expires_at).toBe('2027-01-02T00:00:00Z');
            links.push(data.link);
        }
        expect(new Set(links).size).toBe(2);
        const url = new URL(links[0]);
        expect([url.pathname, url.search]).toEqual(['/invite', '']);
        const token = url.hash.slice(1);
        expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(rpc.mock.calls[0]).toEqual(['create_staff_invitation_link', {
            p_biz: BIZ, p_actor: 'owner', p_staff: CARD, p_token_hash: createHash('sha256').update(token).digest('hex'),
        }]);
        expect(JSON.stringify([rpc.mock.calls, jest.mocked(logError).mock.calls])).not.toContain(token);
    });

    test.each([
        ['STAFF_LINK_FORBIDDEN', 403, 'forbidden'], ['STAFF_LINK_CARD_NOT_FOUND', 404, 'not_found'],
        ['STAFF_LINK_CARD_LINKED', 409, 'card_linked'], ['STAFF_LINK_CARD_CLOSED', 409, 'card_closed'],
    ])('%s', async (message, status, error) => {
        refused(message);
        const response = await make();
        expect(response.status).toBe(status);
        expect(await response.json()).toMatchObject({ ok: false, error, message: expect.any(String) });
    });

    test('a path that is not a card does not reach the database', async () => {
        expect((await make('x')).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a waiting link is read in one business, never with its hash; an old one does not count', async () => {
        const admin = createTableMock({ staff_invitation_links: { data: [{ staff_id: CARD, created_at: 'made', expires_at: 'until' }] } });
        const result = await readLiveStaffLinks(admin as never, BIZ, CARD);
        expect(result).toEqual({ ok: true, links: new Map([[CARD, { created_at: 'made', expires_at: 'until' }]]) });
        expectBusinessScoped(admin, 'staff_invitation_links', BIZ);
        const { calls } = admin.queries[0];
        expect(calls[0]).toEqual(['select', 'staff_id, created_at, expires_at']);
        expect(calls).toEqual(expect.arrayContaining([['eq', 'status', 'pending'], ['gt', 'expires_at', expect.any(String)], ['eq', 'staff_id', CARD]]));
        expect(await readLiveStaffLinks(createTableMock({ staff_invitation_links: { error: { message: 'down' } } }) as never, BIZ)).toEqual({ ok: false, error: { message: 'down' } });
    });
});

describe('the invited master', () => {
    test.each([
        ['STAFF_LINK_INVALID', 404, 'link_invalid'], ['STAFF_LINK_USED', 409, 'link_used'], ['STAFF_LINK_CANCELLED', 409, 'link_cancelled'],
        ['STAFF_LINK_EXPIRED', 409, 'link_expired'], ['STAFF_LINK_OWN_BUSINESS', 409, 'own_business'], ['STAFF_LINK_ALREADY_STAFF', 409, 'already_staff'],
        ['STAFF_LINK_ACCOUNT_CLOSING', 409, 'account_closing'],
    ])('%s', async (message, status, error) => {
        for (const route of [preview, accept]) {
            refused(message);
            const response = await route(request({ token: TOKEN }));
            expect(response.status).toBe(status);
            expect(await response.json()).toMatchObject({ ok: false, error, message: expect.any(String) });
        }
    });

    test('looking and accepting send the hash and the account of the session', async () => {
        for (const [route, command, data] of [[preview, 'staff_invitation_link', OFFER], [accept, 'accept_staff_invitation_link', { ...OFFER, accepted: true }]] as const) {
            rpc.mockResolvedValueOnce({ data, error: null });
            const response = await route(request({ token: TOKEN }));
            expect([response.status, await response.json()]).toEqual([200, { ok: true, data }]);
            expect(rpc).toHaveBeenLastCalledWith(command, { p_token_hash: createHash('sha256').update(TOKEN).digest('hex'), p_actor: 'person' });
        }
    });

    test('something that is not a token does not reach the database', async () => {
        for (const body of [{ token: '' }, { token: 'short' }, { token: `${TOKEN}'` }, { token: 'x'.repeat(201) }, { token: TOKEN, staff_id: CARD }, {}]) {
            expect((await accept(request(body))).status).toBeGreaterThanOrEqual(400);
        }
        expect(rpc).not.toHaveBeenCalled();
    });

    test('no account or too many tries, nothing', async () => {
        jest.mocked(checkRateLimit).mockResolvedValueOnce({ success: false } as never);
        expect((await preview(request({ token: TOKEN }))).status).toBe(429);
        jest.mocked(resolveRequestAuthContext).mockImplementation(async () => NextResponse.json({ ok: false }, { status: 401 }) as never);
        for (const route of [preview, accept]) expect((await route(request({ token: TOKEN }))).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('an unknown failure of the database is not told, a busy one asks to press again', async () => {
        refused('null value in column "biz_id"', 'XX000');
        const response = await accept(request({ token: TOKEN }));
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('biz_id');
        refused('canceling statement due to lock timeout', '55P03');
        expect((await accept(request({ token: TOKEN }))).status).toBe(503);
    });
});
