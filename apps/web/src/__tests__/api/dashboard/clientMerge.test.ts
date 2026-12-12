/**
 * Client card step 3 routes: merge, unmerge, a guest's data deletion and «Из базы». The rules (who may merge, every
 * CLIENT_MERGE_INVALID reason, what a deletion erases) live in SQL and are covered by
 * scripts/test-business-client-card-isolated.cjs; here: validation, the caller's own session reaching the RPC, the
 * codes in `code` / `details.code` (+ `details.reason`), statuses, no database text in answers, no phone in logs, and
 * the lookup's extra platform account (isClient false, key null) without team members.
 */
import { POST as postDelete } from '@/app/api/dashboard/clients/delete-guest-data/route';
import { POST as postLookup } from '@/app/api/dashboard/clients/lookup/route';
import { POST as postMerge } from '@/app/api/dashboard/clients/merge/route';
import { POST as postUnmerge } from '@/app/api/dashboard/clients/unmerge/route';
import { logError } from '@/lib/log';
import { __resetRateLimitMemoryForTests } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

import { createMockRequest } from '../testHelpers';

jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn() }));
jest.mock('@/lib/log', () => ({ ...jest.requireActual('@/lib/log'), logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { headers } = jest.requireMock('next/headers');

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const USER = '123e4567-e89b-42d3-a456-426614174001';
const OTHER = '123e4567-e89b-42d3-a456-426614174002';
const STAFF_USER = '123e4567-e89b-42d3-a456-426614174003';
const GUEST = 'p:+996555123456';
const ACCOUNT = `a:${USER}`;
const rpc = jest.fn();

const call = (handler: (req: Request) => Promise<Response>, path: string) => (body: unknown) =>
    handler(createMockRequest(`http://localhost/api/dashboard/clients/${path}`, { method: 'POST', body }));
const merge = call(postMerge as never, 'merge');
const unmerge = call(postUnmerge as never, 'unmerge');
const erase = call(postDelete as never, 'delete-guest-data');
const lookup = call(postLookup as never, 'lookup');

/** A thenable query builder: every chained call returns itself; awaiting it gives the table's answer. */
function adminMock(tables: Record<string, unknown[]>, contact: unknown[] = []) {
    const from = jest.fn((table: string) => {
        const answer = { data: tables[table] ?? [], error: null };
        const builder: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'in', 'limit']) builder[method] = jest.fn(() => builder);
        builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(answer).then(resolve);
        return builder;
    });
    return { from, rpc: jest.fn(async () => ({ data: contact, error: null })) };
}

describe('client merge routes', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        __resetRateLimitMemoryForTests();
        headers.mockResolvedValue(new Headers());
        (resolveRequestAuthContext as jest.Mock).mockResolvedValue({ supabase: { rpc }, user: { id: USER }, authSource: 'bearer' });
        (getServiceClient as jest.Mock).mockReturnValue(adminMock({}));
    });

    test('merge calls the RPC with the caller\'s session and answers the root key; never cached', async () => {
        rpc.mockResolvedValue({ data: { rootKey: ACCOUNT }, error: null });
        const res = await merge({ bizId: BIZ, sourceKey: GUEST, targetKey: ACCOUNT });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true, rootKey: ACCOUNT });
        expect(res.headers.get('Cache-Control')).toBe('private, no-store');
        expect(rpc).toHaveBeenCalledWith('business_client_merge', { p_biz_id: BIZ, p_source_key: GUEST, p_target_key: ACCOUNT });
    });

    test.each([
        ['a bad key', { bizId: BIZ, sourceKey: 'p:0555', targetKey: ACCOUNT }],
        ['a missing target', { bizId: BIZ, sourceKey: GUEST }],
        ['an unknown field', { bizId: BIZ, sourceKey: GUEST, targetKey: ACCOUNT, force: true }],
    ])('merge refuses %s with 400 before the database', async (_label, body) => {
        expect((await merge(body)).status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each(['same_card', 'account_pair', 'source_merged', 'source_has_children', 'target_merged', 'not_found'])(
        'CLIENT_MERGE_INVALID %s is 409 with the reason in details',
        async (reason) => {
            rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'CLIENT_MERGE_INVALID', details: reason } });
            const res = await merge({ bizId: BIZ, sourceKey: GUEST, targetKey: ACCOUNT });
            const json = await res.json();
            expect(res.status).toBe(409);
            expect(json).toMatchObject({ ok: false, code: 'CLIENT_MERGE_INVALID', details: { code: 'CLIENT_MERGE_INVALID', reason } });
        },
    );

    test('merge by a master is 403 CLIENT_MERGE_FORBIDDEN', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'CLIENT_MERGE_FORBIDDEN' } });
        const res = await merge({ bizId: BIZ, sourceKey: GUEST, targetKey: ACCOUNT });
        expect(res.status).toBe(403);
        expect((await res.json()).details).toEqual({ code: 'CLIENT_MERGE_FORBIDDEN' });
    });

    test('an unexpected database error is a 500 without its text or the key in logs', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key (biz_id, phone_e164)=(…, +996555123456)' } });
        const res = await merge({ bizId: BIZ, sourceKey: GUEST, targetKey: ACCOUNT });
        expect(res.status).toBe(500);
        expect(JSON.stringify(await res.json())).not.toContain('996555123456');
        expect(JSON.stringify((logError as jest.Mock).mock.calls)).not.toContain('996555123456');
    });

    test('unmerge answers the root key; a card that is not merged is 409 not_found', async () => {
        rpc.mockResolvedValueOnce({ data: { ok: true, rootKey: ACCOUNT }, error: null });
        const res = await unmerge({ bizId: BIZ, key: GUEST });
        expect(await res.json()).toEqual({ ok: true, rootKey: ACCOUNT });
        expect(rpc).toHaveBeenCalledWith('business_client_unmerge', { p_biz_id: BIZ, p_key: GUEST });
        rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'CLIENT_MERGE_INVALID', details: 'not_found' } });
        const again = await unmerge({ bizId: BIZ, key: GUEST });
        expect(again.status).toBe(409);
        expect((await again.json()).details).toEqual({ code: 'CLIENT_MERGE_INVALID', reason: 'not_found' });
    });

    test('delete-guest-data answers the counts', async () => {
        rpc.mockResolvedValue({ data: { bookings: 4, reviews: 2, queue: 1, notes: 3 }, error: null });
        const res = await erase({ bizId: BIZ, key: GUEST, confirmLast4: ' 3456 ' });
        expect(await res.json()).toEqual({ ok: true, bookings: 4, reviews: 2, queue: 1, notes: 3 });
        expect(rpc).toHaveBeenCalledWith('business_client_delete_guest_data', { p_biz_id: BIZ, p_key: GUEST, p_confirm_last4: '3456' });
    });

    test.each(['12', 'abcd', '12345'])('delete-guest-data refuses confirm %s with 400 CLIENT_DELETE_CONFIRM_MISMATCH', async (confirmLast4) => {
        const res = await erase({ bizId: BIZ, key: GUEST, confirmLast4 });
        expect(res.status).toBe(400);
        expect((await res.json())).toMatchObject({ code: 'CLIENT_DELETE_CONFIRM_MISMATCH', details: { code: 'CLIENT_DELETE_CONFIRM_MISMATCH' } });
        expect(rpc).not.toHaveBeenCalled();
    });

    test.each([
        ['CLIENT_DELETE_CONFIRM_MISMATCH', '22023', 400],
        ['CLIENT_DELETE_NOT_GUEST', 'P0001', 409],
        ['CLIENT_DELETE_HAS_UPCOMING', 'P0001', 409],
        ['CLIENT_CARD_FORBIDDEN', '42501', 403],
        ['CLIENT_CARD_NOT_FOUND', 'P0002', 404],
    ])('delete-guest-data maps %s', async (code, sqlState, status) => {
        rpc.mockResolvedValue({ data: null, error: { code: sqlState, message: code } });
        const res = await erase({ bizId: BIZ, key: GUEST, confirmLast4: '3456' });
        expect(res.status).toBe(status);
        expect((await res.json()).code).toBe(code);
    });

    test('lookup: the business\'s clients through business_clients_page with the caller\'s session', async () => {
        rpc.mockResolvedValue({ data: { total: 1, items: [
            { key: GUEST, kind: 'guest', name: 'Айгуль', phone: '+996555123456', email: null, visits: 3, lastVisitAt: '2026-12-01T10:00:00Z' },
            { key: ACCOUNT, kind: 'account', name: 'Бек', phone: null, email: 'bek@example.test', visits: 1, lastVisitAt: null },
        ] }, error: null });
        const res = await lookup({ bizId: BIZ, q: 'Айг' });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true, items: [
            { key: GUEST, kind: 'guest', name: 'Айгуль', phone: '+996555123456', email: null, visits: 3, lastVisitAt: '2026-12-01T10:00:00Z', accountId: null, isClient: true },
            { key: ACCOUNT, kind: 'account', name: 'Бек', phone: null, email: 'bek@example.test', visits: 1, lastVisitAt: null, accountId: USER, isClient: true },
        ] });
        expect(rpc).toHaveBeenCalledWith('business_clients_page', { p_biz_id: BIZ, p_search: 'Айг', p_sort: 'lastVisit', p_limit: 20, p_offset: 0 });
    });

    test('lookup: one character answers nothing without the database', async () => {
        expect(await (await lookup({ bizId: BIZ, q: ' a ' })).json()).toEqual({ ok: true, items: [] });
        expect(rpc).not.toHaveBeenCalled();
    });

    test('lookup: an exact phone adds the platform account (not a client: key null) and leaves out the team', async () => {
        rpc.mockResolvedValue({ data: { total: 0, items: [] }, error: null });
        const ADMIN_ROLE = '123e4567-e89b-42d3-a456-426614174004';
        const CLIENT_ROLE = '123e4567-e89b-42d3-a456-426614174005';
        const admin = adminMock({ staff: [{ user_id: STAFF_USER }], businesses: [{ owner_id: USER }], profiles: [{ id: OTHER, full_name: ' Нурлан ' }], bookings: [],
            user_roles: [{ user_id: ADMIN_ROLE, roles: { key: 'admin' } }, { user_id: OTHER, roles: { key: 'client' } }, { user_id: CLIENT_ROLE, roles: [{ key: 'client' }] }] },
            [{ id: OTHER, email: 'hidden@example.test', phone: '996700111222', full_name: null }, { id: STAFF_USER }, { id: USER }, { id: ADMIN_ROLE }]);
        (getServiceClient as jest.Mock).mockReturnValue(admin);
        const res = await lookup({ bizId: BIZ, q: '0700 111 222' });
        expect(await res.json()).toEqual({ ok: true, items: [
            { key: null, kind: 'account', name: 'Нурлан', phone: '+996700111222', email: null, visits: 0, lastVisitAt: null, accountId: OTHER, isClient: false },
        ] });
        expect(admin.rpc).toHaveBeenCalledWith('find_accounts_by_contact', { p_phone_digits: '996700111222' });
    });

    test('lookup: a manager check failure never reaches the service role', async () => {
        const admin = adminMock({});
        (getServiceClient as jest.Mock).mockReturnValue(admin);
        rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'CLIENT_CARD_FORBIDDEN' } });
        const res = await lookup({ bizId: BIZ, q: 'bek@example.test' });
        expect(res.status).toBe(403);
        expect(admin.rpc).not.toHaveBeenCalled();
    });
});
