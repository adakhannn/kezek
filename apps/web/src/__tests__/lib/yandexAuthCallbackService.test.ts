import { runYandexOAuthCallback } from '@/lib/yandexAuthCallbackService';
jest.mock('@/lib/mobileExchangeService', () => ({ ...jest.requireActual('@/lib/mobileExchangeService'), issueMobileSessionGrant: jest.fn(async () => ({ code: 'grant' })) }));
import { issueMobileSessionGrant } from '@/lib/mobileExchangeService';
import { createMockSupabase } from '../api/testHelpers';

describe('yandexAuthCallbackService', () => {
    beforeEach(() => { jest.clearAllMocks(); });
    test('names the account of an existing user, for whom the answer opens a session', async () => {
        const admin = createMockSupabase();
        const updateProfile = jest.fn().mockReturnThis();
        admin.rpc.mockResolvedValue({ data: null, error: null });
        (admin as unknown as {
            auth: {
                admin: {
                    createUser: jest.Mock;
                    listUsers: jest.Mock;
                    getUserById: jest.Mock;
                    updateUserById: jest.Mock;
                };
                signInWithPassword: jest.Mock;
            };
        }).auth.admin = {
            createUser: jest.fn(),
            listUsers: jest.fn(),
            getUserById: jest.fn().mockResolvedValue({
                data: { user: { email: 'test@yandex.ru' } },
                error: null,
            }),
            updateUserById: jest.fn().mockResolvedValue({
                data: {},
                error: null,
            }),
        };
        (admin as unknown as { auth: { signInWithPassword: jest.Mock } }).auth.signInWithPassword = jest.fn().mockResolvedValue({
            data: { session: { access_token: 'access', refresh_token: 'refresh' } },
            error: null,
        });

        admin.from.mockImplementation((table: string) => {
            if (table === 'profiles') {
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnThis(),
                    maybeSingle: jest.fn().mockResolvedValue({
                        data: {
                            id: 'existing-user-id',
                            yandex_id: '123',
                            full_name: 'Аккаунт владельца',
                        },
                        error: null,
                    }),
                    update: updateProfile,
                };
            }
            return admin;
        });

        const result = await runYandexOAuthCallback({
            admin,
            yandexUser: {
                id: '123',
                login: 'testuser',
                default_email: 'test@yandex.ru',
            },
            origin: 'https://kezek.kg',
            randomHex: () => 'temp-password',
        });

        expect(result).toEqual({ signedInUserId: 'existing-user-id' });
        expect(admin.auth.admin?.updateUserById).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ password: expect.anything() }));
        expect((admin as unknown as { auth: { signInWithPassword: jest.Mock } }).auth.signInWithPassword).not.toHaveBeenCalled();
        expect(updateProfile).toHaveBeenCalledWith({
            yandex_id: '123',
            yandex_username: 'testuser',
        });
    });

    test('redirects to sign-in when duplicate email cannot be reconciled', async () => {
        const admin = createMockSupabase();
        admin.rpc.mockResolvedValue({ data: null, error: null });
        (admin as unknown as {
            auth: {
                admin: {
                    createUser: jest.Mock;
                    listUsers: jest.Mock;
                    getUserById: jest.Mock;
                    updateUserById: jest.Mock;
                };
                signInWithPassword: jest.Mock;
            };
        }).auth.admin = {
            createUser: jest.fn().mockResolvedValue({
                data: { user: undefined },
                error: { message: 'email address has already been registered' },
            }),
            listUsers: jest.fn().mockResolvedValue({
                data: { users: [] },
            }),
            getUserById: jest.fn(),
            updateUserById: jest.fn(),
        };
        (admin as unknown as { auth: { signInWithPassword: jest.Mock } }).auth.signInWithPassword = jest.fn();

        admin.from.mockImplementation((table: string) => {
            if (table === 'profiles') {
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnThis(),
                    maybeSingle: jest.fn().mockResolvedValue({
                        data: null,
                        error: null,
                    }),
                };
            }

            if (table === 'auth_users_view') {
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnThis(),
                    maybeSingle: jest.fn().mockResolvedValue({
                        data: null,
                    }),
                };
            }

            return admin;
        });

        const result = await runYandexOAuthCallback({
            admin,
            yandexUser: {
                id: '123',
                login: 'testuser',
                default_email: 'test@yandex.ru',
            },
            origin: 'https://kezek.kg',
            randomHex: () => 'temp-password',
        });

        expect(result).toEqual({ redirectUrl: expect.stringContaining('/auth/sign-in?error=') });
    });

    test('links Yandex to the authenticated user without creating a second session', async () => {
        const admin = createMockSupabase();
        admin.rpc.mockResolvedValue({ data: null, error: null });
        const updateUserById = jest.fn().mockResolvedValue({ data: {}, error: null });
        (admin as any).auth.admin = {
            createUser: jest.fn(),
            listUsers: jest.fn(),
            getUserById: jest.fn().mockResolvedValue({
                data: { user: { id: 'current-user', user_metadata: { existing: true } } },
                error: null,
            }),
            updateUserById,
        };
        (admin as any).auth.signInWithPassword = jest.fn();

        let profileSelectCount = 0;
        admin.from.mockImplementation(() => ({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockImplementation(async () => {
                profileSelectCount += 1;
                return profileSelectCount === 1
                    ? { data: null, error: null }
                    : { data: { id: 'current-user' }, error: null };
            }),
            update: jest.fn().mockReturnThis(),
        }));

        const result = await runYandexOAuthCallback({
            admin: admin as any,
            yandexUser: { id: '123', login: 'linked-user' },
            origin: 'https://kezek.kg',
            linkUserId: 'current-user',
        });

        expect(result).toEqual({ redirectUrl: 'https://kezek.kg/cabinet/profile?linked=yandex' });
        expect(updateUserById).toHaveBeenCalledWith('current-user', expect.objectContaining({
            user_metadata: expect.objectContaining({ yandex_id: '123' }),
        }));
        expect((admin as any).auth.signInWithPassword).not.toHaveBeenCalled();
    });
    describe('an e-mail that already has an account (ARCH-03)', () => {
        function setup(accounts: Array<{ id: string }>) {
            const admin = createMockSupabase();
            const tables: string[] = [];
            admin.rpc.mockImplementation(async (name: string) => (
                name === 'find_accounts_by_contact' ? { data: accounts, error: null } : { data: null, error: null }
            ));
            (admin as unknown as { auth: { admin: Record<string, jest.Mock>; signInWithPassword: jest.Mock } }).auth.admin = {
                createUser: jest.fn().mockResolvedValue({ data: { user: undefined }, error: { message: 'A user with this email address has already been registered' } }),
                getUserById: jest.fn(),
                updateUserById: jest.fn(),
            };
            (admin as unknown as { auth: { signInWithPassword: jest.Mock } }).auth.signInWithPassword = jest.fn();
            admin.from.mockImplementation((table: string) => {
                tables.push(table);
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnThis(),
                    maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
                    insert: jest.fn().mockResolvedValue({ error: null }),
                };
            });
            return { admin, tables };
        }

        const run = (admin: ReturnType<typeof createMockSupabase>, appCodeChallenge?: string) => runYandexOAuthCallback({
            appCodeChallenge,
            admin,
            yandexUser: { id: '777', login: 'owner', default_email: 'Owner@Yandex.ru' },
            origin: 'https://kezek.kg',
            randomHex: () => 'temp-password',
        });

        test('joins the account that confirmed the address, found by an exact lookup', async () => {
            const { admin, tables } = setup([{ id: 'confirmed-user' }]);

            const result = await run(admin);

            expect(admin.rpc).toHaveBeenCalledWith('find_accounts_by_contact', { p_email: 'Owner@Yandex.ru' });
            expect(result).toEqual({ signedInUserId: 'confirmed-user' });
            expect(tables).not.toContain('auth_users_view');
        });

        test('the app gets a one-time grant bound to its challenge, not a session (audit U3)', async () => {
            const { admin } = setup([{ id: 'confirmed-user' }]);

            const result = await run(admin, 'c'.repeat(64));

            expect(issueMobileSessionGrant).toHaveBeenCalledWith({ userId: 'confirmed-user', codeChallenge: 'c'.repeat(64) });
            expect(result).toEqual({ redirectUrl: 'kezek://auth/yandex?code=grant' });
        });

        test('the app is told that the address is taken by a code it can translate', async () => {
            const { admin } = setup([]);

            const result = await run(admin, 'c'.repeat(64));

            expect(issueMobileSessionGrant).not.toHaveBeenCalled();
            expect(result).toEqual({ redirectUrl: 'kezek://auth/yandex?error=email_taken' });
        });

        test('an account that never confirmed the address is not joined', async () => {
            const { admin } = setup([]);

            const result = await run(admin);

            expect(result).toEqual({ redirectUrl: expect.stringMatching(/\/auth\/sign-in\?error=email_taken$/) });
        });
    });
});
