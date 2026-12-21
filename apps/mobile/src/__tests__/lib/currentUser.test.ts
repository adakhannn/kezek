import type { User } from '@supabase/supabase-js';

import { accountDisplayName, fetchCurrentUser, setCurrentUser } from '../../lib/currentUser';
import { queryClient } from '../../lib/queryClient';
import { supabase } from '../../lib/supabase';

const getUser = supabase.auth.getUser as jest.Mock;

describe('the signed-in account', () => {
    afterEach(() => getUser.mockReset());

    test('no session is "nobody", not an error; other failures are thrown', async () => {
        getUser.mockResolvedValueOnce({ data: { user: null }, error: Object.assign(new Error('Auth session missing!'), { name: 'AuthSessionMissingError' }) });
        await expect(fetchCurrentUser()).resolves.toBeNull();

        getUser.mockResolvedValueOnce({ data: { user: null }, error: new Error('network unavailable') });
        await expect(fetchCurrentUser()).rejects.toThrow('network unavailable');
    });

    test('a read that began before the account changed never brings the previous answer back (audit M9)', async () => {
        const user = (id: string, email?: string) => ({ id, email }) as User;
        let answer!: (value: unknown) => void;
        getUser.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        const slow = fetchCurrentUser();
        setCurrentUser(user('user-2'));
        answer({ data: { user: user('user-1') }, error: null });
        await expect(slow).resolves.toEqual({ id: 'user-2' });

        let fail!: (reason: unknown) => void;
        getUser.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
        const failing = fetchCurrentUser();
        setCurrentUser(null);
        fail(new Error('network unavailable'));
        await expect(failing).resolves.toBeNull();
        expect(queryClient.getQueryData(['user'])).toBeNull();
    });

    test('the stored copy of the same account does not replace what the server answered; a fresh one does', () => {
        const user = (email: string) => ({ id: 'user-1', email }) as User;
        queryClient.setQueryData(['user'], user('server@example.com'));
        setCurrentUser(user('stored@example.com'));
        expect(queryClient.getQueryData(['user'])).toMatchObject({ email: 'server@example.com' });
        setCurrentUser(user('fresh@example.com'), { fresh: true });
        expect(queryClient.getQueryData(['user'])).toMatchObject({ email: 'fresh@example.com' });
        queryClient.clear();
    });

    test('a read that never answers becomes a timeout error', async () => {
        jest.useFakeTimers();
        try {
            getUser.mockReturnValueOnce(new Promise(() => undefined));
            const read = fetchCurrentUser();
            jest.advanceTimersByTime(10000);
            await expect(read).rejects.toThrow('Current user request timed out');
        } finally {
            jest.useRealTimers();
        }
    });

    test('the account is named by the profile name, then the sign-in name, then the e-mail or phone', () => {
        const user = { email: 'a@example.com', phone: '+996555000111', user_metadata: { full_name: 'Google Name' } };
        expect(accountDisplayName('Айбек Асанов', user)).toBe('Айбек Асанов');
        expect(accountDisplayName('  ', user)).toBe('Google Name');
        expect(accountDisplayName(null, { ...user, user_metadata: { name: 'Given' } })).toBe('Given');
        expect(accountDisplayName(null, { ...user, user_metadata: {} })).toBe('a@example.com');
        expect(accountDisplayName(null, { email: undefined, phone: '+996555000111', user_metadata: {} })).toBe('+996555000111');
        expect(accountDisplayName(null, { email: undefined, phone: undefined, user_metadata: {} })).toBeNull();
    });
});
