import { handleTelegramLogin } from '@/lib/telegramLoginService';
import { createMockSupabase } from '../api/testHelpers';

const issueSession = jest.fn(async () => ({ accessToken: 'access-token', refreshToken: 'refresh-token' }));

describe('telegramLoginService', () => {
    beforeEach(() => {
        issueSession.mockClear();
    });

    test('never rotates the password and fails closed when no session can be issued', async () => {
        const admin = createMockSupabase();
        const updateUserById = jest.fn();
        (admin as unknown as { auth: { admin: Record<string, jest.Mock> } }).auth.admin = {
            getUserById: jest.fn(),
            updateUserById,
            createUser: jest.fn(),
        };
        admin.from.mockImplementation(() => ({
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            maybeSingle: jest.fn().mockResolvedValue({
                data: { id: 'existing-user-id', telegram_id: 1, full_name: 'X' },
                error: null,
            }),
            update: jest.fn().mockReturnThis(),
        }));
        const failingSession = jest.fn(async () => {
            throw new Error('Sign-in session unavailable');
        });

        const result = await handleTelegramLogin({
            admin,
            normalized: { telegram_id: 1, full_name: 'X', telegram_username: null, telegram_photo_url: null },
            issueSession: failingSession,
        });

        expect(failingSession).toHaveBeenCalledWith('existing-user-id');
        expect(updateUserById).not.toHaveBeenCalled();
        expect(result).toEqual({
            ok: false,
            error: 'internal',
            message: 'Не удалось подготовить сессию',
            details: { code: 'session_error' },
            status: 500,
        });
        expect(JSON.stringify(result)).not.toMatch(/password/i);
    });

    test('returns sign-in payload for an existing Telegram profile', async () => {
        const admin = createMockSupabase();
        const updateProfile = jest.fn().mockReturnThis();
        (admin as unknown as {
            auth: {
                admin: {
                    getUserById: jest.Mock;
                    updateUserById: jest.Mock;
                    createUser: jest.Mock;
                };
            };
        }).auth.admin = {
            getUserById: jest.fn(),
            updateUserById: jest.fn(),
            createUser: jest.fn(),
        };

        admin.from.mockImplementation((table: string) => {
            if (table === 'profiles') {
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnThis(),
                    maybeSingle: jest.fn().mockResolvedValue({
                        data: {
                            id: 'existing-user-id',
                            telegram_id: 123456789,
                            full_name: 'Аккаунт владельца',
                        },
                        error: null,
                    }),
                    update: updateProfile,
                };
            }

            return admin;
        });

        admin.auth.admin.getUserById.mockResolvedValue({
            data: { user: { email: 'telegram_123456789@telegram.local' } },
            error: null,
        });
        admin.auth.admin.updateUserById.mockResolvedValue({
            data: { user: { id: 'existing-user-id' } },
            error: null,
        });

        const result = await handleTelegramLogin({
            admin,
            normalized: {
                telegram_id: 123456789,
                full_name: 'Test User',
                telegram_username: 'testuser',
                telegram_photo_url: null,
            },
            randomHex: (size) => `hex-${size}`,
            issueSession,
        });

        expect(result).toEqual({
            ok: true,
            data: {
                userId: 'existing-user-id',
                accessToken: 'access-token',
                refreshToken: 'refresh-token',
                redirect: '/',
                linkage: 'existing',
            },
        });
        expect(updateProfile).toHaveBeenCalledWith({
            telegram_username: 'testuser',
            telegram_photo_url: null,
            telegram_verified: true,
        });
    });

    test('fills an empty profile name from Telegram without overwriting user names', async () => {
        const admin = createMockSupabase();
        const updateProfile = jest.fn().mockReturnThis();
        (admin as unknown as {
            auth: {
                admin: {
                    getUserById: jest.Mock;
                    updateUserById: jest.Mock;
                    createUser: jest.Mock;
                };
            };
        }).auth.admin = {
            getUserById: jest.fn().mockResolvedValue({
                data: { user: { email: 'telegram_123456789@telegram.local' } },
                error: null,
            }),
            updateUserById: jest.fn().mockResolvedValue({ data: {}, error: null }),
            createUser: jest.fn(),
        };
        admin.from.mockImplementation((table: string) => {
            if (table === 'profiles') {
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnThis(),
                    maybeSingle: jest.fn().mockResolvedValue({
                        data: { id: 'existing-user-id', telegram_id: 123456789, full_name: null },
                        error: null,
                    }),
                    update: updateProfile,
                };
            }
            return admin;
        });

        const result = await handleTelegramLogin({
            admin,
            normalized: {
                telegram_id: 123456789,
                full_name: 'Adakhan',
                telegram_username: 'adakhan',
                telegram_photo_url: null,
            },
            randomHex: (size) => `hex-${size}`,
            issueSession,
        });

        expect(result.ok).toBe(true);
        expect(updateProfile).toHaveBeenCalledWith({
            full_name: 'Adakhan',
            telegram_username: 'adakhan',
            telegram_photo_url: null,
            telegram_verified: true,
        });
    });

    test('creates new user/profile when telegram is not linked yet', async () => {
        const admin = createMockSupabase();
        (admin as unknown as {
            auth: {
                admin: {
                    getUserById: jest.Mock;
                    updateUserById: jest.Mock;
                    createUser: jest.Mock;
                };
            };
        }).auth.admin = {
            getUserById: jest.fn(),
            updateUserById: jest.fn(),
            createUser: jest.fn(),
        };

        const maybeSingle = jest.fn().mockResolvedValue({
            data: null,
            error: null,
        });
        const insert = jest.fn().mockResolvedValue({ error: null });

        admin.from.mockImplementation((table: string) => {
            if (table === 'profiles') {
                return {
                    select: jest.fn().mockReturnThis(),
                    eq: jest.fn().mockReturnThis(),
                    maybeSingle,
                    insert,
                    update: jest.fn().mockReturnThis(),
                };
            }

            return admin;
        });

        admin.auth.admin.createUser.mockResolvedValue({
            data: { user: { id: 'new-user-id' } },
            error: null,
        });
        admin.auth.admin.getUserById.mockResolvedValue({
            data: { user: { email: null } },
            error: null,
        });
        admin.auth.admin.updateUserById.mockResolvedValue({
            data: { user: { id: 'new-user-id' } },
            error: null,
        });

        const result = await handleTelegramLogin({
            admin,
            normalized: {
                telegram_id: 222333444,
                full_name: 'New User',
                telegram_username: 'newuser',
                telegram_photo_url: null,
            },
            randomHex: (size) => `hex-${size}`,
            issueSession,
        });

        expect(result).toEqual({
            ok: true,
            data: {
                userId: 'new-user-id',
                accessToken: 'access-token',
                refreshToken: 'refresh-token',
                redirect: '/',
                linkage: 'created',
            },
        });
        expect(admin.auth.admin.createUser).toHaveBeenCalled();
        expect(insert).toHaveBeenCalled();
    });

    describe('an account without a profile (B-114)', () => {
        const signUp = async (opts: { created: boolean; saved: boolean; left?: string; found?: string[] }) => {
            const admin = createMockSupabase();
            const found = [null, ...(opts.found ?? [])];
            const insert = jest.fn().mockResolvedValue({ error: opts.saved ? null : { message: 'insert failed' } });
            admin.from.mockImplementation(() => ({
                select: jest.fn().mockReturnThis(),
                eq: jest.fn().mockReturnThis(),
                maybeSingle: jest.fn(async () => {
                    const id = found.shift();
                    return { data: id ? { id, telegram_id: 42, full_name: null } : null, error: null };
                }),
                insert,
            }));
            admin.rpc.mockResolvedValue({ data: opts.left ? [{ id: opts.left }] : [], error: null });
            (admin as unknown as { auth: { admin: Record<string, jest.Mock> } }).auth.admin = {
                createUser: jest.fn().mockResolvedValue(opts.created
                    ? { data: { user: { id: 'new-user-id' } }, error: null }
                    : { data: { user: null }, error: { message: 'already registered' } }),
                getUserById: jest.fn(async (id: string) => ({ data: { user: { id } }, error: null })),
            };
            const result = await handleTelegramLogin({
                admin,
                normalized: { telegram_id: 42, full_name: 'Aibek', telegram_username: 'aibek', telegram_photo_url: null },
                issueSession,
            });
            return { result, insert, admin };
        };

        test('no session while the profile is not saved: the next attempt could not find the account', async () => {
            const { result } = await signUp({ created: true, saved: false });
            expect(result).toMatchObject({ ok: false, status: 500, details: { code: 'auth_error' } });
            expect(issueSession).not.toHaveBeenCalled();
        });

        test('the next attempt finishes the account that was left', async () => {
            const { result, insert, admin } = await signUp({ created: false, saved: true, left: 'half-made' });
            expect(admin.rpc).toHaveBeenCalledWith('find_accounts_by_contact', { p_email: 'telegram_42@telegram.local' });
            expect(insert).toHaveBeenCalledWith({
                id: 'half-made', telegram_id: 42, full_name: 'Aibek', telegram_username: 'aibek', telegram_photo_url: null, telegram_verified: true,
            });
            expect(result).toMatchObject({ ok: true, data: { userId: 'half-made', linkage: 'created' } });
        });

        test('a parallel attempt that was quicker wins', async () => {
            const { result } = await signUp({ created: true, saved: false, found: ['new-user-id'] });
            expect(result).toMatchObject({ ok: true, data: { userId: 'new-user-id' } });
        });
    });

    test('returns internal error when auth user creation fails', async () => {
        const admin = createMockSupabase();
        (admin as unknown as {
            auth: {
                admin: {
                    getUserById: jest.Mock;
                    updateUserById: jest.Mock;
                    createUser: jest.Mock;
                };
            };
        }).auth.admin = {
            getUserById: jest.fn(),
            updateUserById: jest.fn(),
            createUser: jest.fn(),
        };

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

            return admin;
        });

        admin.auth.admin.createUser.mockResolvedValue({
            data: { user: undefined },
            error: { message: 'create failed' },
        });
        admin.rpc.mockResolvedValue({ data: [], error: null });

        const result = await handleTelegramLogin({
            admin,
            normalized: {
                telegram_id: 123456789,
                full_name: 'Test User',
                telegram_username: 'testuser',
                telegram_photo_url: null,
            },
            randomHex: (size) => `hex-${size}`,
            issueSession,
        });

        expect(result).toEqual({
            ok: false,
            error: 'internal',
            message: 'Ошибка создания пользователя',
            details: { code: 'auth_error' },
            status: 500,
        });
    });
});
