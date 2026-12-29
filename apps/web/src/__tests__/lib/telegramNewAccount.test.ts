import { createAccountForNewTelegram } from '@/lib/telegramLoginService';

type Row = { id: string; telegram_verified: boolean | null } | null;

function makeAdmin(rows: Row[], opts: { createError?: boolean; insertError?: boolean; left?: string; signedIn?: boolean } = {}) {
    const lookups = [...rows];
    const insert = jest.fn().mockResolvedValue({ error: opts.insertError ? { message: 'insert failed' } : null });
    const createUser = jest.fn().mockResolvedValue(
        opts.createError ? { data: { user: null }, error: { message: 'exists' } } : { data: { user: { id: 'new-user' } }, error: null },
    );
    // The account an earlier attempt left without a profile: found by its confirmed address.
    const rpc = jest.fn().mockResolvedValue({ data: opts.left ? [{ id: opts.left }] : [], error: null });
    const getUserById = jest.fn(async (id: string) => ({ data: { user: { id, last_sign_in_at: opts.signedIn ? '2026-12-01T09:00:00Z' : undefined } }, error: null }));
    const admin = {
        from: jest.fn(() => ({
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: lookups.shift() ?? null, error: null }) }) }),
            insert,
        })),
        auth: { admin: { createUser, getUserById } },
        rpc,
    };
    return { admin: admin as never, insert, createUser, rpc };
}

describe('createAccountForNewTelegram (bot sign-in)', () => {
    test('creates a verified account for a Telegram no profile uses', async () => {
        const { admin, createUser, insert, rpc } = makeAdmin([null]);
        await expect(createAccountForNewTelegram(admin, 42, '  Айбек  ', () => 'p')).resolves.toBe(true);
        expect(createUser).toHaveBeenCalledWith(expect.objectContaining({ email: 'telegram_42@telegram.local', email_confirm: true }));
        expect(insert).toHaveBeenCalledWith({ id: 'new-user', full_name: 'Айбек', telegram_id: 42, telegram_verified: true });
        expect(rpc).not.toHaveBeenCalled();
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

    test('fails when the profile cannot be saved, unless a parallel request has saved it', async () => {
        await expect(createAccountForNewTelegram(makeAdmin([null, null], { insertError: true }).admin, 42, null)).rejects.toThrow('Account creation failed');
        const parallel = makeAdmin([null, { id: 'new-user', telegram_verified: true }], { insertError: true });
        await expect(createAccountForNewTelegram(parallel.admin, 42, null)).resolves.toBe(true);
    });

    test('finishes an account that an earlier attempt left without a profile (B-114)', async () => {
        const { admin, insert, rpc } = makeAdmin([null], { createError: true, left: 'half-made' });
        await expect(createAccountForNewTelegram(admin, 42, 'Айбек')).resolves.toBe(true);
        expect(rpc).toHaveBeenCalledWith('find_accounts_by_contact', { p_email: 'telegram_42@telegram.local' });
        expect(insert).toHaveBeenCalledWith({ id: 'half-made', full_name: 'Айбек', telegram_id: 42, telegram_verified: true });
    });

    test('never takes over an account somebody has signed in to, whoever made it', async () => {
        const { admin, insert } = makeAdmin([null, null], { createError: true, left: 'in-use', signedIn: true });
        await expect(createAccountForNewTelegram(admin, 42, 'Айбек')).rejects.toThrow('Account creation failed');
        expect(insert).not.toHaveBeenCalled();
    });

    test('leaves an account that has a profile alone: its owner may have unlinked this Telegram', async () => {
        const { admin } = makeAdmin([null, null], { createError: true, left: 'unlinked', insertError: true });
        await expect(createAccountForNewTelegram(admin, 42, 'Айбек')).rejects.toThrow('Account creation failed');
    });

    test('fails when the account cannot be created at all', async () => {
        const { admin, insert } = makeAdmin([null, null], { createError: true });
        await expect(createAccountForNewTelegram(admin, 42, 'Айбек')).rejects.toThrow('Account creation failed');
        expect(insert).not.toHaveBeenCalled();
    });
});
