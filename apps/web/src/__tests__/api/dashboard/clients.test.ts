/**
 * POST /api/dashboard/clients and POST /api/dashboard/clients/card (client card step 1). The rules (who may read,
 * guests by phone, the confirmed-phone merge, «Потрачено», the team hidden) live in SQL and are covered by
 * scripts/test-business-client-card-isolated.cjs; here: validation, the caller's own session reaching the RPC,
 * the request language, the flat answer and the mapping of refusals without database text.
 */
import { POST as postList } from '@/app/api/dashboard/clients/route';
import { POST as postCard } from '@/app/api/dashboard/clients/card/route';
import { listManagedBusinessRoles } from '@/lib/businessManagerAccess';
import { __resetRateLimitMemoryForTests } from '@/lib/rateLimit';
import { resolveRequestAuthContext } from '@/lib/requestAuthContext';
import { getServiceClient } from '@/lib/supabaseService';

import { createMockRequest } from '../testHelpers';

jest.mock('@/lib/requestAuthContext', () => ({ resolveRequestAuthContext: jest.fn() }));
const insert = jest.fn();
/** What the business has: its section switches and its packages on sale. */
let sectionRows: { section: string; is_on: boolean }[] = [];
let plansOnSale: { data: { id: string }[] | null; error: { code: string } | null } = { data: [], error: null };
const plansQuery = () => ({ eq: jest.fn(() => ({ eq: jest.fn(() => ({ limit: jest.fn(async () => plansOnSale) })) })) });
const admin = {
    from: jest.fn((table: string) => {
        if (table === 'visit_package_plans') return { select: jest.fn(plansQuery) };
        if (table === 'business_sections') return { select: jest.fn(() => ({ eq: jest.fn(async () => ({ data: sectionRows, error: null })) })) };
        return { insert };
    }),
};
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn(() => admin) }));
jest.mock('@/lib/businessManagerAccess', () => ({
    ...jest.requireActual('@/lib/businessManagerAccess'),
    listManagedBusinessRoles: jest.fn(),
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn() }));

const { headers } = jest.requireMock('next/headers');
const { getLocaleFromCookieServer } = jest.requireMock('@/lib/cookies');

const BIZ = '123e4567-e89b-42d3-a456-426614174000';
const USER = '123e4567-e89b-42d3-a456-426614174001';
const KEY = `a:${USER}`;
const rpc = jest.fn();

const list = (body: unknown) => postList(createMockRequest('http://localhost/api/dashboard/clients', { method: 'POST', body }));
const card = (body: unknown) => postCard(createMockRequest('http://localhost/api/dashboard/clients/card', { method: 'POST', body }));

const cardData = {
    timezone: 'Asia/Bishkek',
    client: { key: KEY, kind: 'account', name: 'Жылдыз', phone: '+996700111222', email: null, firstVisitAt: '2026-10-01T04:00:00Z' },
    summary: { lastVisitAt: null, visits: 0, noShows: 0, cancellations: 0, spent: 0, favoriteStaffName: null, favoriteServiceName: null },
    upcoming: [],
    history: [],
    historyTotal: 0,
    packages: [],
};

describe('client card routes', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        __resetRateLimitMemoryForTests();
        sectionRows = [];
        plansOnSale = { data: [], error: null };
        headers.mockResolvedValue(new Headers());
        getLocaleFromCookieServer.mockResolvedValue(null);
        (resolveRequestAuthContext as jest.Mock).mockResolvedValue({ supabase: { rpc }, user: { id: USER }, authSource: 'bearer' });
        (listManagedBusinessRoles as jest.Mock).mockResolvedValue(new Map([[BIZ, 'manager']]));
        rpc.mockResolvedValue({ data: { total: 1, items: [{ key: KEY }] }, error: null });
        insert.mockResolvedValue({ error: null });
    });

    test('the list calls the RPC with the caller\'s session and answers flat, never cached', async () => {
        const res = await list({ bizId: BIZ, search: '  0555 12 ', sort: 'spent', limit: 10, offset: 20 });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true, total: 1, items: [{ key: KEY }] });
        expect(res.headers.get('Cache-Control')).toBe('private, no-store');
        expect(rpc).toHaveBeenCalledWith('business_clients_page', { p_biz_id: BIZ, p_search: '0555 12', p_sort: 'spent', p_limit: 10, p_offset: 20 });
    });

    test('list defaults: last visit, 30 rows, first page, no search', async () => {
        await list({ bizId: BIZ, search: '   ' });
        expect(rpc).toHaveBeenCalledWith('business_clients_page', { p_biz_id: BIZ, p_search: null, p_sort: 'lastVisit', p_limit: 30, p_offset: 0 });
    });

    test.each([
        ['no business', {}],
        ['a bad business id', { bizId: 'nope' }],
        ['an unknown sort', { bizId: BIZ, sort: 'name' }],
        ['a long search', { bizId: BIZ, search: 'x'.repeat(101) }],
        ['a limit above 100', { bizId: BIZ, limit: 101 }],
        ['an unknown field', { bizId: BIZ, phone: '+996555123456' }],
    ])('the list refuses %s with 400 before reading anything', async (_label, body) => {
        const res = await list(body);
        expect(res.status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('no session is 401', async () => {
        const { NextResponse } = await import('next/server');
        (resolveRequestAuthContext as jest.Mock).mockResolvedValue(NextResponse.json({ ok: false }, { status: 401 }));
        const res = await list({ bizId: BIZ });
        expect(res.status).toBe(401);
        expect((await res.json()).error).toBe('auth');
    });

    test.each([
        ['CLIENT_CARD_FORBIDDEN', '42501', 403, 'forbidden'],
        ['CLIENT_CARD_NOT_FOUND', 'P0002', 404, 'not_found'],
        ['CLIENT_CARD_BAD_KEY', '22023', 400, 'validation'],
        ['connection reset by db-host-7', 'XX000', 500, 'internal'],
    ])('%s becomes %s without database text', async (message, code, status, error) => {
        rpc.mockResolvedValue({ data: null, error: { code, message } });
        const res = await card({ bizId: BIZ, key: KEY });
        const body = await res.json();
        expect(res.status).toBe(status);
        expect(body.ok).toBe(false);
        expect(body.error).toBe(error);
        expect(JSON.stringify(body)).not.toContain('db-host-7');
        expect(JSON.stringify(body)).not.toContain('CLIENT_CARD');
    });

    test('opening a card (first page) records client_card_opened with the business and the role only', async () => {
        headers.mockResolvedValue(new Headers({ 'x-kezek-locale': 'ky' }));
        rpc.mockResolvedValue({ data: cardData, error: null });
        const res = await card({ bizId: BIZ, key: KEY });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true, ...cardData, packageSale: null });
        expect(rpc).toHaveBeenCalledWith('business_client_card', { p_biz_id: BIZ, p_key: KEY, p_history_limit: 50, p_history_offset: 0, p_locale: 'ky' });
        expect(listManagedBusinessRoles).toHaveBeenCalledWith(getServiceClient(), USER);
        expect(admin.from).toHaveBeenCalledWith('analytics_events');
        expect(insert).toHaveBeenCalledTimes(1);
        expect(insert).toHaveBeenCalledWith({ event_type: 'client_card_opened', biz_id: BIZ, source: 'mobile', client_id: null, metadata: { role: 'manager' } });
        expect(JSON.stringify(insert.mock.calls)).not.toContain('+996700111222');
        expect(JSON.stringify(insert.mock.calls)).not.toContain(USER);
    });

    test('a master opening a card (viewer.role staff, step 2) is recorded as staff without reading the managers\' roles', async () => {
        rpc.mockResolvedValue({ data: { ...cardData, viewer: { role: 'staff', canSeeMoney: false, canManageAllNotes: false } }, error: null });
        expect((await card({ bizId: BIZ, key: KEY })).status).toBe(200);
        expect(listManagedBusinessRoles).not.toHaveBeenCalled();
        expect(insert).toHaveBeenCalledWith(expect.objectContaining({ event_type: 'client_card_opened', metadata: { role: 'staff' } }));
    });

    test.each([
        ['an account and a package on sale', 'account', [{ id: 'p' }], [], 'ready'],
        ['a guest: a package belongs to an account', 'guest', [{ id: 'p' }], [], 'account_needed'],
        ['nothing on sale', 'account', [], [], null],
        ['the owner keeps «Пакеты визитов» off', 'account', [{ id: 'p' }], [{ section: 'visit_packages', is_on: false }], null],
    ])('packageSale, %s', async (_label, kind, plans, rows, expected) => {
        plansOnSale = { data: plans as { id: string }[], error: null };
        sectionRows = rows as { section: string; is_on: boolean }[];
        rpc.mockResolvedValue({ data: { ...cardData, client: { ...cardData.client, kind } }, error: null });
        expect((await (await card({ bizId: BIZ, key: KEY })).json()).packageSale).toBe(expected);
    });

    test('packageSale: a master is never offered a sale; an unread plan list hides the button, the card opens', async () => {
        plansOnSale = { data: [{ id: 'p' }], error: null };
        rpc.mockResolvedValue({ data: { ...cardData, viewer: { role: 'staff', canSeeMoney: false, canManageAllNotes: false } }, error: null });
        expect((await (await card({ bizId: BIZ, key: KEY })).json()).packageSale).toBeNull();
        expect(admin.from).not.toHaveBeenCalledWith('visit_package_plans');

        plansOnSale = { data: null, error: { code: '57014' } };
        rpc.mockResolvedValue({ data: cardData, error: null });
        const res = await card({ bizId: BIZ, key: KEY });
        expect(res.status).toBe(200);
        expect((await res.json()).packageSale).toBeNull();
    });

    test('«Показать ещё» pages record nothing and read no role', async () => {
        rpc.mockResolvedValue({ data: cardData, error: null });
        const res = await card({ bizId: BIZ, key: KEY, historyLimit: 20, historyOffset: 40 });
        expect(res.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('business_client_card', { p_biz_id: BIZ, p_key: KEY, p_history_limit: 20, p_history_offset: 40, p_locale: 'ru' });
        expect(listManagedBusinessRoles).not.toHaveBeenCalled();
        expect(insert).not.toHaveBeenCalled();
    });

    test('the site\'s cookie language without the header; a platform admin is recorded as platform_admin from the web', async () => {
        getLocaleFromCookieServer.mockResolvedValue('en');
        (resolveRequestAuthContext as jest.Mock).mockResolvedValue({ supabase: { rpc }, user: { id: USER }, authSource: 'cookie' });
        (listManagedBusinessRoles as jest.Mock).mockResolvedValue(new Map());
        rpc.mockResolvedValue({ data: { ...cardData, client: { ...cardData.client, key: 'p:+996555123456', kind: 'guest' } }, error: null });
        await card({ bizId: BIZ, key: 'p:+996555123456' });
        expect(rpc).toHaveBeenCalledWith('business_client_card', { p_biz_id: BIZ, p_key: 'p:+996555123456', p_history_limit: 50, p_history_offset: 0, p_locale: 'en' });
        expect(insert).toHaveBeenCalledWith(expect.objectContaining({ source: 'web', metadata: { role: 'platform_admin' } }));
    });

    test('a failed card or an unreadable role records nothing; a failed write never fails the card', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: 'P0002', message: 'CLIENT_CARD_NOT_FOUND' } });
        expect((await card({ bizId: BIZ, key: KEY })).status).toBe(404);
        expect(insert).not.toHaveBeenCalled();

        rpc.mockResolvedValue({ data: cardData, error: null });
        (listManagedBusinessRoles as jest.Mock).mockRejectedValue(new Error('roles down'));
        expect((await card({ bizId: BIZ, key: KEY })).status).toBe(200);
        expect(insert).not.toHaveBeenCalled();

        (listManagedBusinessRoles as jest.Mock).mockResolvedValue(new Map([[BIZ, 'owner']]));
        insert.mockResolvedValue({ error: { code: 'XX000', message: 'disk full' } });
        expect((await card({ bizId: BIZ, key: KEY })).status).toBe(200);
        insert.mockRejectedValue(new Error('network'));
        expect((await card({ bizId: BIZ, key: KEY })).status).toBe(200);
    });

    test.each([
        ['a key without a prefix', { bizId: BIZ, key: USER }],
        ['a local guest phone', { bizId: BIZ, key: 'p:0555123456' }],
        ['an account key that is not a uuid', { bizId: BIZ, key: 'a:123' }],
        ['a history page above 100', { bizId: BIZ, key: KEY, historyLimit: 500 }],
    ])('the card refuses %s with 400', async (_label, body) => {
        const res = await card(body);
        expect(res.status).toBe(400);
        expect(rpc).not.toHaveBeenCalled();
    });
});
