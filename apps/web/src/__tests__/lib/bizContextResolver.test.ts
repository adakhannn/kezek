import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { resolveBizContextForManagers } from '@/lib/bizContextResolver';
import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { AuthSessionMissingError } from '@supabase/supabase-js';
import { logError, logWarn } from '@/lib/log';

jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseServerClient: jest.fn(),
    createSupabaseAdminClient: jest.fn(),
}));

jest.mock('@/lib/log', () => ({
    logDebug: jest.fn(),
    logError: jest.fn(),
    logWarn: jest.fn(),
}));

const requestHeaders = new Map<string, string>();
jest.mock('next/headers', () => ({ headers: async () => ({ get: (key: string) => requestHeaders.get(key) ?? null }) }));

const ME = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';

type Answer = { data: unknown; error: { message: string } | null };
type Answers = { current: Answer; roles: Answer; owned: Answer; kezek: Answer };

const found = (data: unknown): Answer => ({ data, error: null });
const failed: Answer = { data: null, error: { message: 'timeout' } };
const biz = (id: string, ownerId: string | null = null, name = id) => ({ id, name, slug: id, rating_score: null, tz: 'Asia/Bishkek', owner_id: ownerId, branch_limit: 1 });
const saved = (id: string, ownerId: string | null = null) => found({ biz_id: id, business: biz(id, ownerId) });
const role = (id: string, key: string, ownerId: string | null = null) => ({ biz_id: id, role: { key }, business: biz(id, ownerId) });

/** The database of the resolver: an answer per question, and the list of what was asked. */
function database(answers: Partial<Answers>) {
    const all: Answers = { current: found(null), roles: found([]), owned: found(null), kezek: found(null), ...answers };
    const asked: Array<{ table: string; columns: string; filters: string[] }> = [];
    const client = {
        from: (table: string) => {
            const read = { table, columns: '', filters: [] as string[] };
            asked.push(read);
            const answer = () => {
                if (table === 'user_current_business') return all.current;
                if (table === 'user_roles') return all.roles;
                if (table === 'businesses') return read.filters.includes('slug=kezek') ? all.kezek : all.owned;
                throw new Error(`${table} must not be read`);
            };
            const chain: any = {
                select: (columns: string) => { read.columns = columns; return chain; },
                eq: (column: string, value: string) => { read.filters.push(`${column}=${value}`); return chain; },
                not: () => chain,
                order: () => chain,
                limit: () => chain,
                maybeSingle: async () => answer(),
                then: (resolve: (value: Answer) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve().then(answer).then(resolve, reject),
            };
            return chain;
        },
    };
    return { client, asked };
}

/** A token as Supabase Auth signs it; only the account in it matters here. */
const tokenOf = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.s`;

describe('resolveBizContextForManagers – выбор бизнеса', () => {
    const mockSupabase: any = { auth: { getUser: jest.fn(), getSession: jest.fn() }, rpc: jest.fn() };

    /** The database answers so; returns what the resolver asked of it. */
    const given = (answers: Partial<Answers>, { superAdmin = false } = {}) => {
        const { client, asked } = database(answers);
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(client);
        mockSupabase.rpc.mockResolvedValue({ data: superAdmin, error: null });
        return asked;
    };

    beforeEach(() => {
        jest.resetAllMocks();
        requestHeaders.clear();
        (createSupabaseServerClient as jest.Mock).mockResolvedValue(mockSupabase);
        mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: ME, email: 'owner@example.com' } }, error: null });
        mockSupabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
        given({});
    });

    test('выбирает бизнес по owner_id, если нет current_biz и ролей', async () => {
        const asked = given({ owned: found(biz('biz-owner-1', ME, 'Owner Biz')) });

        await expect(resolveBizContextForManagers()).resolves.toMatchObject({
            bizId: 'biz-owner-1', userId: ME, access: 'owner', business: { id: 'biz-owner-1', name: 'Owner Biz', city: null, branch_limit: 1 },
        });
        const columns = 'id,name,slug,rating_score,tz,owner_id,branch_limit,contact_phone,contact_whatsapp,contact_email,website_url,in_catalog';
        expect(asked.map(({ table, columns: read }) => [table, read.includes(columns)])).toEqual([
            ['user_current_business', true], ['user_roles', true], ['businesses', true],
        ]);
    });

    test('выбирает бизнес только по user_roles (роль owner, без owner_id)', async () => {
        given({ roles: found([role('biz-by-role', 'owner')]) });
        await expect(resolveBizContextForManagers()).resolves.toMatchObject({ bizId: 'biz-by-role', userId: ME, access: 'owner', business: { name: 'biz-by-role', city: null } });
    });

    test('несколько бизнесов по user_roles: выбирается детерминированно по biz_id', async () => {
        given({ roles: found([role('biz-zzz', 'owner'), role('biz-000', 'staff'), role('biz-aaa', 'owner')]) });
        await expect(resolveBizContextForManagers()).resolves.toMatchObject({ bizId: 'biz-aaa' });
    });

    test('бросает NO_BIZ_ACCESS, если бизнес не найден ни по каким правилам', async () => {
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({
            name: 'BizAccessError', code: 'NO_BIZ_ACCESS',
            diagnostics: { checkedUserRoles: true, checkedOwnerId: true, hasCurrentBizRecord: false, ownedBusinessesFound: 0 },
        });
    });

    test('старая роль admin (снята в 20261231510000) бизнес не открывает', async () => {
        given({ current: saved('biz-by-role'), roles: found([role('biz-by-role', 'admin')]) });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'NO_BIZ_ACCESS' });
    });

    test('super_admin без current_biz, но с бизнесом kezek', async () => {
        given({ kezek: found(biz('biz-kezek', STRANGER, 'Kelchi')) }, { superAdmin: true });
        await expect(resolveBizContextForManagers()).resolves.toMatchObject({ bizId: 'biz-kezek', access: 'super_admin' });
    });

    test('super_admin без current_biz со своим бизнесом открывает свой, а не kezek', async () => {
        given({ roles: found([role('biz-own', 'owner')]), kezek: found(biz('biz-kezek')) }, { superAdmin: true });
        await expect(resolveBizContextForManagers()).resolves.toMatchObject({ bizId: 'biz-own', access: 'owner' });

        given({ owned: found(biz('biz-mine', ME)), kezek: found(biz('biz-kezek')) }, { superAdmin: true });
        await expect(resolveBizContextForManagers()).resolves.toMatchObject({ bizId: 'biz-mine', access: 'owner' });
    });

    test('super_admin с current_biz возвращает выбранный бизнес из user_current_business', async () => {
        given({ current: saved('biz-super-picked', STRANGER) }, { superAdmin: true });
        await expect(resolveBizContextForManagers()).resolves.toMatchObject({
            bizId: 'biz-super-picked', access: 'super_admin', business: { id: 'biz-super-picked', owner_id: STRANGER },
        });
    });

    test('super_admin, который владеет выбранным бизнесом, открывает его как владелец', async () => {
        given({ current: saved('biz-mine', ME) }, { superAdmin: true });
        await expect(resolveBizContextForManagers()).resolves.toMatchObject({ bizId: 'biz-mine', access: 'owner' });
    });

    test('отсутствие прав: current_biz без допустимой роли не меняется на другой свой бизнес → NO_BIZ_ACCESS', async () => {
        const asked = given({ current: saved('biz-lost', STRANGER), roles: found([role('biz-lost', 'staff'), role('biz-other', 'owner')]), owned: found(biz('biz-mine', ME)) });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({
            code: 'NO_BIZ_ACCESS', diagnostics: { currentBizId: 'biz-lost', hasCurrentBizRecord: true, currentBizHasAllowedRole: false },
        });
        expect(asked.map(({ table }) => table)).toEqual(['user_current_business', 'user_roles']);
    });

    // ARCH-06: the cabinet and the selector use one rule, and a failed read never switches business.
    test('an owner by owner_id keeps the selected business without a role row', async () => {
        given({ current: saved('biz-owned-2', ME) });
        await expect(resolveBizContextForManagers()).resolves.toMatchObject({ bizId: 'biz-owned-2', access: 'owner' });
    });

    test('a failed current-business read is SERVICE_UNAVAILABLE, not an auto-selected other business', async () => {
        given({ current: failed, roles: found([role('biz-other', 'owner')]) });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    });

    test('a failed role read during auto-select is SERVICE_UNAVAILABLE, not the owner_id fallback', async () => {
        const asked = given({ roles: failed, owned: found(biz('biz-mine', ME)) });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        expect(asked.map(({ table }) => table)).not.toContain('businesses');
    });

    test('a failed role read never says "no access": it opens the business only to whom the roles are not needed', async () => {
        given({ current: saved('biz-1', STRANGER), roles: failed });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });

        given({ current: saved('biz-1', ME), roles: failed });
        await expect(resolveBizContextForManagers()).resolves.toMatchObject({ bizId: 'biz-1', access: 'owner' });

        // A super admin may be a co-owner of it: opened as super_admin, the business would refuse them what belongs to its owner.
        given({ current: saved('biz-1', STRANGER), roles: failed }, { superAdmin: true });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    });

    test('a failed read of the owned businesses is SERVICE_UNAVAILABLE', async () => {
        given({ owned: failed });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    });

    // The rule is written once (managesBusiness); this holds the two ways to it together.
    test.each([
        [ME, 'owner'], [ME, 'staff'], [ME, null], [STRANGER, 'owner'], [STRANGER, 'admin'], [STRANGER, 'manager'], [STRANGER, 'staff'], [STRANGER, null], [null, 'owner'], [null, null],
    ])('owner_id %s with the role %s: the cabinet opens exactly when the business can be selected', async (ownerId, key) => {
        const rows: Record<string, unknown> = {
            businesses: { id: 'biz-1', owner_id: ownerId },
            user_roles: key ? [{ role_id: 7 }] : [],
            roles: key ? [{ id: 7, key }] : [],
        };
        const setter: any = {
            from: (table: string) => {
                const chain: any = {
                    select: () => chain, eq: () => chain, maybeSingle: async () => found(rows[table]),
                    then: (resolve: (value: Answer) => unknown) => resolve(found(rows[table])),
                };
                return chain;
            },
        };
        const selectable = (await managerAccessToBusiness(setter, ME, 'biz-1')) === 'manager';

        given({ current: saved('biz-1', ownerId), roles: found(key ? [role('biz-1', key, ownerId)] : []) });
        const opened = await resolveBizContextForManagers().then(({ access }) => access === 'owner', () => false);
        expect(opened).toBe(selectable);
    });

    describe('one round trip (B-102)', () => {
        const signedInAs = (sub: string) => mockSupabase.auth.getSession.mockResolvedValue({ data: { session: { access_token: tokenOf(sub) } }, error: null });

        test('the business is read while the session is being checked, and an owner costs no further question', async () => {
            signedInAs(ME);
            const asked = given({ current: saved('biz-1', ME) });
            let answerAuth: (value: unknown) => void = () => {};
            mockSupabase.auth.getUser.mockReturnValueOnce(new Promise((resolve) => { answerAuth = resolve; }));

            const pending = resolveBizContextForManagers();
            await new Promise((resolve) => setImmediate(resolve));
            expect(asked.map(({ table, filters }) => [table, filters])).toEqual([
                ['user_current_business', [`user_id=${ME}`]], ['user_roles', [`user_id=${ME}`]],
            ]);
            answerAuth({ data: { user: { id: ME } }, error: null });

            await expect(pending).resolves.toMatchObject({ bizId: 'biz-1', access: 'owner' });
            expect(asked).toHaveLength(2);
            expect(mockSupabase.rpc).not.toHaveBeenCalled();
        });

        test('the mobile app: the account comes from the Bearer token of the request', async () => {
            requestHeaders.set('authorization', `Bearer ${tokenOf(ME)}`);
            const asked = given({ current: saved('biz-1', ME) });
            await expect(resolveBizContextForManagers()).resolves.toMatchObject({ bizId: 'biz-1' });
            expect(asked).toHaveLength(2);
            expect(mockSupabase.auth.getSession).not.toHaveBeenCalled();
        });

        test('what was read for the account of the token is thrown away when the session belongs to another one', async () => {
            signedInAs(STRANGER);
            const asked = given({ current: saved('biz-stranger', STRANGER) });
            await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'NO_BIZ_ACCESS' });
            expect(asked.map(({ filters }) => filters[0])).toEqual([`user_id=${STRANGER}`, `user_id=${STRANGER}`, `user_id=${ME}`, `user_id=${ME}`]);
        });

        test('a rejected token opens nothing, although its account has a business', async () => {
            signedInAs(STRANGER);
            given({ current: saved('biz-stranger', STRANGER) });
            mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: 'invalid JWT', status: 403, code: 'bad_jwt' } });
            await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' });
        });
    });

    test('бросает NOT_AUTHENTICATED при отсутствии пользователя', async () => {
        (mockSupabase.auth.getUser as jest.Mock).mockResolvedValueOnce({
            data: { user: null },
            error: null,
        });

        await expect(resolveBizContextForManagers()).rejects.toMatchObject({
            code: 'NOT_AUTHENTICATED',
        });
    });

    test('не завершает сессию при временной сетевой ошибке Supabase Auth', async () => {
        (mockSupabase.auth.getUser as jest.Mock).mockResolvedValueOnce({
            data: { user: null },
            error: { message: 'fetch failed', status: 0, code: 'unexpected_failure' },
        });

        await expect(resolveBizContextForManagers()).rejects.toMatchObject({
            code: 'SERVICE_UNAVAILABLE',
            message: 'AUTH_SERVICE_UNAVAILABLE',
        });
    });

    test('redirects a normally signed-out guest instead of claiming a network failure', async () => {
        const missingSession = new AuthSessionMissingError();
        expect(missingSession.status).toBe(400);
        (mockSupabase.auth.getUser as jest.Mock).mockResolvedValueOnce({
            data: {user: null}, error: missingSession,
        });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({code: 'NOT_AUTHENTICATED'});
        expect(createSupabaseAdminClient).not.toHaveBeenCalled();
    });

    test('does not treat an arbitrary Auth400 response as a missing session', async () => {
        (mockSupabase.auth.getUser as jest.Mock).mockResolvedValueOnce({
            data: {user: null}, error: {message: 'provider configuration error', status: 400},
        });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({code: 'SERVICE_UNAVAILABLE'});
        expect(createSupabaseAdminClient).not.toHaveBeenCalled();
    });

    test.each([
        ['bad_jwt', 'invalid JWT: unable to parse or verify signature'],
        ['refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found'],
        ['session_expired', 'Session expired'],
    ])('a 400 %s is an unauthenticated session (sign-in / 401), logged as a warning (KEZEK-WEB-7)', async (code, message) => {
        (mockSupabase.auth.getUser as jest.Mock).mockResolvedValueOnce({
            data: { user: null }, error: { message, status: 400, code },
        });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'NOT_AUTHENTICATED' });
        expect(logError).not.toHaveBeenCalled();
        expect(logWarn).toHaveBeenCalledWith('AuthBiz', 'User authentication failed',
            expect.objectContaining({ errorCode: code, errorStatus: 400 }));
    });

    test('an auth outage (5xx) stays an error and SERVICE_UNAVAILABLE', async () => {
        (mockSupabase.auth.getUser as jest.Mock).mockResolvedValueOnce({
            data: { user: null }, error: { message: 'upstream', status: 502, code: 'unexpected_failure' },
        });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        expect(logError).toHaveBeenCalledWith('AuthBiz', 'User authentication failed', expect.objectContaining({ errorStatus: 502 }));
        expect(logWarn).not.toHaveBeenCalledWith('AuthBiz', 'User authentication failed', expect.anything());
    });

    test('a rate-limited auth check (429) is not a sign-out', async () => {
        (mockSupabase.auth.getUser as jest.Mock).mockResolvedValueOnce({
            data: { user: null }, error: { message: 'rate limited', status: 429, code: 'over_request_rate_limit' },
        });
        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        expect(logError).not.toHaveBeenCalled();
    });

    test('считает отклонённую сервером сессию неавторизованной', async () => {
        (mockSupabase.auth.getUser as jest.Mock).mockResolvedValueOnce({
            data: { user: null },
            error: { message: 'invalid session', status: 401, code: 'session_not_found' },
        });

        await expect(resolveBizContextForManagers()).rejects.toMatchObject({
            code: 'NOT_AUTHENTICATED',
        });
    });
});

