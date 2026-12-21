import { createAccountForNewTelegram } from '@/lib/telegramLoginService';

type Row = { id: string; telegram_verified: boolean | null } | null;

function makeAdmin(rows: Row[], opts: { createError?: boolean; insertError?: boolean } = {}) {
    const lookups = [...rows];
    const insert = jest.fn().mockResolvedValue({ error: opts.insertError ? { message: 'insert failed' } : null });
    const createUser = jest.fn().mockResolvedValue(
        opts.createError ? { data: { user: null }, error: { message: 'exists' } } : { data: { user: { id: 'new-user' } }, error: null },
    );
    const deleteUser = jest.fn().mockResolvedValue({ error: null });
    const admin = {
        from: jest.fn(() => ({
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: lookups.shift() ?? null, error: null }) }) }),
            insert,
        })),
        auth: { admin: { createUser, deleteUser } },
    };
    return { admin: admin as never, insert, createUser, deleteUser };
}

describe('createAccountForNewTelegram (bot sign-in)', () => {
    test('creates a verified account for a Telegram no profile uses', async () => {
        const { admin, createUser, insert } = makeAdmin([null]);
        await expect(createAccountForNewTelegram(admin, 42, '  Айбек  ', () => 'p')).resolves.toBe(true);
        expect(createUser).toHaveBeenCalledWith(expect.objectContaining({ email: 'telegram_42@telegram.local', email_confirm: true }));
        expect(insert).toHaveBeenCalledWith({ id: 'new-user', full_name: 'Айбек', telegram_id: 42, telegram_verified: true });
    });

    test('never takes over a profile that carries the id unverified', async () => {
        const { admin, createUser } = makeAdmin([{ id: 'someone', telegram_verified: false }]);
        await expect(createAccountForNewTelegram(admin, 42, 'X')).resolves.toBe(false);
        expect(createUser).not.toHaveBeenCalled();
    });

    test('accepts an account a parallel request has just created', async () => {
        const { admin } = makeAdmin([null, { id: 'new-user', telegram_verified: true }], { createError: true });
        await expect(createAccountForNewTelegram(admin, 42, null)).resolves.toBe(true);
    });

    test('removes the auth user when the profile cannot be saved', async () => {
        const { admin, deleteUser } = makeAdmin([null], { insertError: true });
        await expect(createAccountForNewTelegram(admin, 42, null)).rejects.toThrow('Account creation failed');
        expect(deleteUser).toHaveBeenCalledWith('new-user');
    });
});
