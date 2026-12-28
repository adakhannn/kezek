import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { resolveBizContextForManagers } from '@/lib/bizContextResolver';
import { BizAccessError } from '@/lib/authDiagnostics';
import { MANAGER_ROLE_KEYS } from '@/lib/authContext';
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

/** Thenable для мока запросов без maybeSingle (user_roles, roles). */
function makeThenable(data: unknown) {
    const chain: any = {
        then(resolve: (v: any) => void) {
            resolve({ data, error: null });
        },
        select: () => chain,
        eq: () => chain,
    };
    return chain;
}

describe('resolveBizContextForManagers – выбор бизнеса', () => {
    const mockSupabase: any = {
        auth: {
            getUser: jest.fn(),
        },
        rpc: jest.fn(),
    };

    const mockAdmin: any = {
        from: jest.fn(() => mockAdmin),
        select: jest.fn(() => mockAdmin),
        eq: jest.fn(() => mockAdmin),
        not: jest.fn(() => mockAdmin),
        in: jest.fn(() => mockAdmin),
        order: jest.fn(() => mockAdmin),
        limit: jest.fn(() => mockAdmin),
        maybeSingle: jest.fn(),
    };

    beforeEach(() => {
        jest.resetAllMocks();
        (createSupabaseServerClient as jest.Mock).mockResolvedValue(mockSupabase);
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(mockAdmin);

        (mockSupabase.auth.getUser as jest.Mock).mockResolvedValue({
            data: { user: { id: 'user-1', email: 'owner@example.com' } },
            error: null,
        });

        // по умолчанию не super_admin
        (mockSupabase.rpc as jest.Mock).mockResolvedValue({ data: false, error: null });

        // цепочка для from().select().eq().maybeSingle() и т.д. (resetAllMocks сбрасывает реализации)
        (mockAdmin.from as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.select as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.eq as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.order as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.limit as jest.Mock).mockReturnValue(mockAdmin);
        // Every successful resolution ends with one canonical business
        // metadata lookup. Individual tests can override earlier calls with
        // mockResolvedValueOnce while retaining this safe default.
        (mockAdmin.maybeSingle as jest.Mock).mockResolvedValue({
            data: {
                id: 'resolved-biz',
                name: 'Resolved Biz',
                slug: 'resolved-biz',
                rating_score: null,
                tz: 'Asia/Bishkek',
                owner_id: null,
                branch_limit: 1,
            },
            error: null,
        });

        expect(MANAGER_ROLE_KEYS.size).toBeGreaterThan(0);
    });

    test('выбирает бизнес по owner_id, если нет current_biz и ролей', async () => {
        // user_current_business: нет записи
        (mockAdmin.maybeSingle as jest.Mock)
            // user_current_business
            .mockResolvedValueOnce({ data: null, error: null })
            // owned business via owner_id
            .mockResolvedValueOnce({
                data: { id: 'biz-owner-1', slug: 'owner-biz', name: 'Owner Biz' },
                error: null,
            })
            // canonical business metadata returned with the authorized context
            .mockResolvedValueOnce({
                data: {
                    id: 'biz-owner-1',
                    slug: 'owner-biz',
                    name: 'Owner Biz',
                    rating_score: null,
                    tz: 'Asia/Bishkek',
                    owner_id: 'user-1',
                    branch_limit: 2,
                },
                error: null,
            });

        // user_roles / roles: пусто
        (mockAdmin.from as jest.Mock)
            .mockReturnValueOnce(mockAdmin) // user_current_business
            .mockReturnValueOnce(mockAdmin) // user_roles all
            .mockReturnValueOnce(mockAdmin) // roles all
            .mockReturnValueOnce(mockAdmin) // businesses by owner_id (maybeSingle)
            .mockReturnValueOnce(mockAdmin); // businesses count

        (mockAdmin.select as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.eq as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.order as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.limit as jest.Mock).mockReturnValue(mockAdmin);

        const result = await resolveBizContextForManagers();
        expect(result.bizId).toBe('biz-owner-1');
        expect(result.userId).toBe('user-1');
        expect(result.business).toMatchObject({
            id: 'biz-owner-1',
            name: 'Owner Biz',
            city: null,
            branch_limit: 2,
        });
        expect(mockAdmin.select).toHaveBeenCalledWith(
            'id,name,slug,rating_score,tz,owner_id,branch_limit,contact_phone,contact_whatsapp,contact_email,website_url,in_catalog',
        );
    });

    test('super_admin без current_biz, но с бизнесом kezek', async () => {
        (mockSupabase.rpc as jest.Mock).mockResolvedValueOnce({ data: true, error: null });

        // user_current_business → нет
        (mockAdmin.maybeSingle as jest.Mock)
            // current biz
            .mockResolvedValueOnce({ data: null, error: null })
            // kezek business
            .mockResolvedValueOnce({
                data: { id: 'biz-kezek', slug: 'kezek', name: 'Kelchi' },
                error: null,
            });

        (mockAdmin.from as jest.Mock)
            .mockReturnValueOnce(mockAdmin) // user_current_business
            .mockReturnValueOnce(mockAdmin); // businesses where slug = 'kezek'

        (mockAdmin.select as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.eq as jest.Mock).mockReturnValue(mockAdmin);

        const result = await resolveBizContextForManagers();
        expect(result.bizId).toBe('biz-kezek');
    });

    test('бросает NO_BIZ_ACCESS, если бизнес не найден ни по каким правилам', async () => {
        // user_current_business: нет
        (mockAdmin.maybeSingle as jest.Mock).mockResolvedValue({ data: null, error: null });

        (mockAdmin.from as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.select as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.eq as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.in as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.order as jest.Mock).mockReturnValue(mockAdmin);
        (mockAdmin.limit as jest.Mock).mockReturnValue(mockAdmin);

        // user_roles / roles → пусто
        (mockAdmin as any).data = null;

        await expect(resolveBizContextForManagers()).rejects.toBeInstanceOf(BizAccessError);
    });

    test('выбирает бизнес только по user_roles (роль owner, без owner_id)', async () => {
        (mockAdmin.from as jest.Mock).mockImplementation((table: string) => {
            if (table === 'user_current_business') return mockAdmin;
            if (table === 'user_roles')
                return makeThenable([{ biz_id: 'biz-by-role', role_id: 'role-owner' }]);
            if (table === 'roles')
                return makeThenable([{ id: 'role-owner', key: 'owner' }]);
            return mockAdmin;
        });
        (mockAdmin.maybeSingle as jest.Mock).mockResolvedValueOnce({ data: null, error: null });

        const result = await resolveBizContextForManagers();
        expect(result.bizId).toBe('biz-by-role');
        expect(result.userId).toBe('user-1');
    });

    test('старая роль admin (снята в 20261231510000) бизнес не открывает', async () => {
        (mockAdmin.from as jest.Mock).mockImplementation((table: string) => {
            if (table === 'user_current_business') return mockAdmin;
            if (table === 'user_roles')
                return makeThenable([{ biz_id: 'biz-by-role', role_id: 'role-admin' }]);
            if (table === 'roles')
                return makeThenable([{ id: 'role-admin', key: 'admin' }]);
            return mockAdmin;
        });
        (mockAdmin.maybeSingle as jest.Mock).mockResolvedValueOnce({ data: { biz_id: 'biz-by-role' }, error: null });

        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'NO_BIZ_ACCESS' });
    });

    test('super_admin с current_biz возвращает выбранный бизнес из user_current_business', async () => {
        (mockSupabase.rpc as jest.Mock).mockResolvedValueOnce({ data: true, error: null });
        (mockAdmin.maybeSingle as jest.Mock)
            .mockResolvedValueOnce({ data: { biz_id: 'biz-super-picked' }, error: null })
            .mockResolvedValueOnce({
                data: { id: 'biz-super-picked', slug: 'picked', name: 'Picked Biz' },
                error: null,
            });

        const result = await resolveBizContextForManagers();
        expect(result.bizId).toBe('biz-super-picked');
    });

    test('несколько бизнесов по user_roles: выбирается детерминированно по biz_id', async () => {
        (mockAdmin.from as jest.Mock).mockImplementation((table: string) => {
            if (table === 'user_current_business') return mockAdmin;
            if (table === 'user_roles')
                return makeThenable([
                    { biz_id: 'biz-zzz', role_id: 'r1' },
                    { biz_id: 'biz-aaa', role_id: 'r1' },
                ]);
            if (table === 'roles') return makeThenable([{ id: 'r1', key: 'owner' }]);
            return mockAdmin;
        });
        (mockAdmin.maybeSingle as jest.Mock).mockResolvedValueOnce({ data: null, error: null });

        const result = await resolveBizContextForManagers();
        expect(result.bizId).toBe('biz-aaa');
    });

    test('отсутствие прав: current_biz без допустимой роли и нет автовыбора → NO_BIZ_ACCESS', async () => {
        (mockAdmin.from as jest.Mock).mockImplementation((table: string) => {
            if (table === 'user_current_business') return mockAdmin;
            if (table === 'user_roles')
                return makeThenable([{ biz_id: 'biz-lost', role_id: 'role-staff' }]);
            if (table === 'roles')
                return makeThenable([{ id: 'role-staff', key: 'staff' }]);
            return mockAdmin;
        });
        (mockAdmin.maybeSingle as jest.Mock).mockResolvedValueOnce({
            data: { biz_id: 'biz-lost' },
            error: null,
        });

        await expect(resolveBizContextForManagers()).rejects.toMatchObject({
            code: 'NO_BIZ_ACCESS',
        });
    });

    // ARCH-06: the cabinet and the selector use one rule, and a failed read never switches business.
    test('an owner by owner_id keeps the selected business without a role row', async () => {
        (mockAdmin.from as jest.Mock).mockImplementation((table: string) => {
            if (table === 'user_roles' || table === 'roles') throw new Error(`${table} must not be read for the owner`);
            return mockAdmin;
        });
        (mockAdmin.maybeSingle as jest.Mock)
            .mockResolvedValueOnce({ data: { biz_id: 'biz-owned-2' }, error: null }) // user_current_business
            .mockResolvedValueOnce({ data: { id: 'biz-owned-2', owner_id: 'user-1' }, error: null }); // owner check

        const result = await resolveBizContextForManagers();
        expect(result.bizId).toBe('biz-owned-2');
    });

    test('the business read ahead of the access check never leaves the resolver when the access is refused', async () => {
        (mockAdmin.from as jest.Mock).mockImplementation((table: string) => {
            if (table === 'user_roles' || table === 'roles') return makeThenable([]);
            return mockAdmin;
        });
        const foreign = { id: 'biz-foreign', owner_id: 'someone-else', name: 'Foreign' };
        (mockAdmin.maybeSingle as jest.Mock)
            .mockResolvedValueOnce({ data: { biz_id: 'biz-foreign' }, error: null }) // user_current_business
            .mockResolvedValue({ data: foreign, error: null }); // owner check and the metadata read with it

        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'NO_BIZ_ACCESS' });
    });

    test('the super admin check and the current business are asked for together, the business is read once', async () => {
        let answerSuper: (value: unknown) => void = () => {};
        (mockSupabase.rpc as jest.Mock).mockReturnValueOnce(new Promise((resolve) => { answerSuper = resolve; }));
        (mockAdmin.maybeSingle as jest.Mock)
            .mockResolvedValueOnce({ data: { biz_id: 'biz-1' }, error: null })
            .mockResolvedValue({ data: { id: 'biz-1', owner_id: 'user-1', name: 'Mine' }, error: null });

        const pending = resolveBizContextForManagers();
        await new Promise((resolve) => setImmediate(resolve));
        expect(mockAdmin.from).toHaveBeenCalledWith('user_current_business');
        answerSuper({ data: false, error: null });

        await expect(pending).resolves.toMatchObject({ bizId: 'biz-1', business: { name: 'Mine' } });
        // The current business, the access check and the metadata.
        expect(mockAdmin.maybeSingle).toHaveBeenCalledTimes(3);
    });

    test('a failed current-business read is SERVICE_UNAVAILABLE, not an auto-selected other business', async () => {
        (mockAdmin.maybeSingle as jest.Mock).mockResolvedValueOnce({ data: null, error: { message: 'timeout' } });

        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        expect(mockAdmin.from).not.toHaveBeenCalledWith('user_roles');
    });

    test('a failed role read during auto-select is SERVICE_UNAVAILABLE, not the owner_id fallback', async () => {
        (mockAdmin.from as jest.Mock).mockImplementation((table: string) => {
            if (table === 'user_roles') {
                const chain: any = { select: () => chain, eq: () => chain, then: (resolve: (v: unknown) => void) => resolve({ data: null, error: { message: 'timeout' } }) };
                return chain;
            }
            if (table === 'roles') return makeThenable([]);
            return mockAdmin;
        });
        (mockAdmin.maybeSingle as jest.Mock).mockResolvedValueOnce({ data: null, error: null });

        await expect(resolveBizContextForManagers()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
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

