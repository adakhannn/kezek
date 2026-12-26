/** «Отключить аккаунт» of a master's card (docs/api/STAFF_AND_FINANCE.md), and what the owner sees of the account. */
jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    withRateLimit: jest.fn((_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
    RateLimitConfigs: { normal: {} },
}));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { createTableMock, expectBusinessScoped, type RecordedQuery } from '../testHelpers';

import { POST } from '@/app/api/staff/[id]/account/detach/route';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logWarn } from '@/lib/log';
import { readStaffAccount } from '@/lib/staffAccount';
import { getServiceClient } from '@/lib/supabaseService';

const [CARD, BIZ] = [1, 2].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
const updates = (query: RecordedQuery) => query.calls.some(([method]) => method === 'update');
const detach = (id = CARD) => POST(new Request('http://localhost/api', { method: 'POST' }), { params: Promise.resolve({ id }) });

/** The card, the rights of its account and what the update changed. */
function database({ card = { id: CARD, biz_id: BIZ, user_id: 'person' }, updated = [{ id: CARD }], updateError = null, administrator = false }: {
    card?: Record<string, unknown> | null; updated?: unknown[]; updateError?: unknown; administrator?: boolean;
} = {}) {
    const admin = createTableMock({
        staff: (query) => updates(query) ? { data: updateError ? null : updated, error: updateError } : { data: card },
        businesses: { data: { owner_id: 'owner' } },
        user_roles: { data: [] },
        branch_admins: { data: administrator ? [{ branch_id: 'b' }] : [] },
    });
    jest.mocked(getServiceClient).mockReturnValue(admin as never);
    return admin;
}
const actor = (userId: string) => jest.mocked(getBizContextForManagers).mockResolvedValue({ bizId: BIZ, userId, supabase: { rpc: jest.fn(async () => ({ data: false, error: null })) } } as never);

beforeEach(() => {
    jest.clearAllMocks();
    actor('owner');
});

test('the owner detaches the account that was just checked; the card itself is not touched', async () => {
    const admin = database({ administrator: true });
    const response = await detach();
    expect([response.status, (await response.json()).data]).toEqual([200, { detached: true }]);
    const { calls } = admin.queries.find(updates)!;
    expect(calls).toEqual([['update', { user_id: null }], ['eq', 'id', CARD], ['eq', 'biz_id', BIZ], ['eq', 'user_id', 'person'], ['select', 'id']]);
});

test('a card without an account: there is nothing to detach', async () => {
    const admin = database({ card: { id: CARD, biz_id: BIZ, user_id: null } });
    expect((await (await detach()).json()).data).toEqual({ detached: false });
    expect(admin.queries.some(updates)).toBe(false);
});

test.each([
    ['a card of another business', { card: { id: CARD, biz_id: 'other', user_id: 'person' } }, 404, 'not_found'],
    ['no such card', { card: null }, 404, 'not_found'],
    ['another person took the card in between', { updated: [] }, 409, 'conflict'],
    ['the database refused', { updateError: { message: 'secret detail', code: 'XX000' } }, 500, 'internal'],
])('%s', async (_title, state, status, error) => {
    database(state);
    const response = await detach();
    const body = await response.json();
    expect([response.status, body.ok, body.error]).toEqual([status, false, error]);
    expect(body.message).not.toContain('secret');
});

test('only the owner detaches a person with rights over the business', async () => {
    actor('somebody');
    const admin = database({ administrator: true });
    const response = await detach();
    expect([response.status, (await response.json()).error]).toEqual([403, 'forbidden']);
    expect(admin.queries.some(updates)).toBe(false);
});

test('a path that is not a card does not reach the database', async () => {
    const admin = database();
    expect((await detach('x')).status).toBe(400);
    expect(admin.queries).toEqual([]);
});

describe('what the owner sees of the account', () => {
    const read = (user: object | null, name: string | null = ' Айгуль Садыкова ', administrator = false) => {
        const admin = createTableMock({ profiles: { data: name === null ? null : { full_name: name } }, branch_admins: { data: administrator ? [{ branch_id: 'b' }] : [] } });
        admin.auth.admin.getUserById.mockResolvedValue({ data: { user }, error: user ? null : { message: 'down' } });
        return { admin, account: readStaffAccount(admin as never, BIZ, 'person') };
    };

    test.each([
        ['an address', { email: 'aigul.sadykova@gmail.com' }, 'ai•••@gmail.com'],
        ['a short address', { email: 'ab@mail.ru' }, 'a•••@mail.ru'],
        ['a number is known to the owner better', { email: 'aigul@gmail.com', phone: '996555123456' }, '•••• 34 56'],
        ['an account made through Telegram', { email: 'telegram_42@telegram.local', phone: '' }, 'Telegram'],
        ['a confirmed number', { email: 'person@auth.kezek.invalid', phone: '996555123456' }, '•••• 34 56'],
        ['nothing to show', { email: 'person@auth.kezek.invalid' }, null],
    ])('%s', async (_title, user, contact) => {
        await expect(read(user).account).resolves.toEqual({ name: 'Айгуль Садыкова', contact, administrator: false });
    });

    test('an administrator is named as one, only in this business', async () => {
        const { admin, account } = read({ email: 'a@b.kg' }, null, true);
        await expect(account).resolves.toEqual({ name: null, contact: 'a•••@b.kg', administrator: true });
        expectBusinessScoped(admin, 'branch_admins', BIZ, 'branches.biz_id');
    });

    test('an account that could not be read leaves the rest', async () => {
        await expect(read(null).account).resolves.toEqual({ name: 'Айгуль Садыкова', contact: null, administrator: false });
        expect(logWarn).toHaveBeenCalled();
    });
});
