/**
 * POST /api/dashboard/clients/import: validation, the caller's own session reaching the RPC, refusals by code, nothing of
 * the file in logs. The rules (who is new, the team, rights, erasure) are in scripts/test-business-client-card-isolated.cjs.
 */
import { POST } from '@/app/api/dashboard/clients/import/route';
import { logError } from '@/lib/log';
import { __resetRateLimitMemoryForTests } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';

import { createMockRequest } from '../testHelpers';

jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ ...jest.requireActual('@/lib/log'), logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const rows = [{ name: 'Айпери', phone: '+996555123456' }];
const rpc = jest.fn();
const load = (body: unknown) => (POST as unknown as (req: Request) => Promise<Response>)(
    createMockRequest('http://localhost/api/dashboard/clients/import', { method: 'POST', body }) as unknown as Request,
);

beforeEach(() => {
    jest.clearAllMocks();
    __resetRateLimitMemoryForTests();
    (resolveRequestAuthContext as jest.Mock).mockResolvedValue({ supabase: { rpc }, user: { id: BIZ }, authSource: 'cookie' });
});

test('passes the rows to the RPC with the caller session and answers the counts', async () => {
    const counts = { total: 1, added: 1, existing: 0, duplicates: 0, invalid: 0, team: 0 };
    rpc.mockResolvedValue({ data: counts, error: null });
    const res = await load({ bizId: BIZ, rows, apply: false });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await res.json()).toEqual({ ok: true, ...counts });
    expect(rpc).toHaveBeenCalledWith('business_clients_import', { p_biz_id: BIZ, p_rows: rows, p_apply: false });
});

test.each([
    [{ bizId: BIZ, rows: [], apply: true }],
    [{ bizId: BIZ, rows }],
    [{ bizId: BIZ, rows: [{ ...rows[0], email: 'a@example.test' }], apply: true }],
    [{ bizId: BIZ, rows: Array.from({ length: 3001 }, () => rows[0]), apply: true }],
])('refuses a wrong body %#', async (body) => {
    const res = await load(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'CLIENT_IMPORT_BAD_ROWS' });
    expect(rpc).not.toHaveBeenCalled();
});

test.each([
    ['CLIENT_CARD_FORBIDDEN', '42501', 403],
    ['CLIENT_IMPORT_LIMIT', 'P0001', 409],
])('%s', async (message, code, status) => {
    rpc.mockResolvedValue({ data: null, error: { code, message } });
    const res = await load({ bizId: BIZ, rows, apply: true });
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ ok: false, code: message });
});

test('a database failure is a plain 500 and logs neither names nor phones', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'boom +996555123456 Айпери' } });
    const res = await load({ bizId: BIZ, rows, apply: true });
    expect(res.status).toBe(500);
    expect(JSON.stringify([await res.json(), jest.mocked(logError).mock.calls])).not.toMatch(/996555123456|Айпери|boom/);
});
