import * as SecureStore from 'expo-secure-store';

import { createTranslate } from '../../i18n/translate';
import { countPendingShiftOperations, signOutConfirmationText, signOutSafely } from '../../lib/signOut';
import { queryClient } from '../../lib/queryClient';
import { supabase } from '../../lib/supabase';

describe('signOutSafely', () => {
    const auth = supabase.auth as unknown as {
        getSession: jest.Mock;
        signOut: jest.Mock;
        _removeSession?: jest.Mock;
    };
    const secureStore = new Map<string, string>();
    const USER_1_LEGACY_QUEUE = JSON.stringify([{ type: 'addItem', data: {}, timestamp: 't', owner: { userId: 'user-1', staffId: 'staff-1' } }]);

    beforeEach(() => {
        secureStore.clear();
        auth.getSession = jest.fn().mockResolvedValue({
            data: { session: { user: { id: 'user-1' } } },
            error: null,
        });
        auth.signOut = jest.fn();
        auth._removeSession = jest.fn().mockResolvedValue(undefined);
        jest.spyOn(queryClient, 'clear').mockImplementation(() => undefined);
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) =>
            secureStore.get(key) ?? null,
        );
        (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => {
            secureStore.delete(key);
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('uses normal remote sign-out when available', async () => {
        [
            'google_mobile_active_login_v1',
            'telegram_mobile_active_login_v1',
            'whatsapp_mobile_active_attempt_v1',
            'shift_offline_queue',
            'shift_offline_cache',
            'kezek.offline.bookings.user-1',
            'kezek_staff_selection_user-1',
        ].forEach((key) => secureStore.set(key, 'sensitive'));
        // The legacy queue provably belongs to the person signing out (audit M6).
        secureStore.set('shift_offline_queue', USER_1_LEGACY_QUEUE);
        auth.signOut.mockResolvedValue({ error: null });

        await expect(signOutSafely()).resolves.toEqual({ usedLocalFallback: false });
        expect(auth._removeSession).not.toHaveBeenCalled();
        expect(queryClient.clear).toHaveBeenCalledTimes(1);
        expect([...secureStore.keys()]).toEqual([]);
    });

    test('clears the local session when remote sign-out fails', async () => {
        auth.signOut.mockImplementation(async (options?: { scope?: string }) => {
            if (options?.scope === 'local') {
                return { error: null };
            }
            throw new TypeError('Network request failed');
        });

        await expect(signOutSafely()).resolves.toEqual({ usedLocalFallback: true });
        expect(auth.signOut).toHaveBeenLastCalledWith({ scope: 'local' });
        expect(auth._removeSession).not.toHaveBeenCalled();
    });

    test('falls back when Supabase returns an auth error', async () => {
        auth.signOut
            .mockResolvedValueOnce({ error: new Error('sign-out unavailable') })
            .mockResolvedValueOnce({ error: null });

        await expect(signOutSafely()).resolves.toEqual({ usedLocalFallback: true });
        expect(auth.signOut).toHaveBeenLastCalledWith({ scope: 'local' });
    });

    test('uses private removal only if local scope is unavailable', async () => {
        auth.signOut
            .mockRejectedValueOnce(new TypeError('Network request failed'))
            .mockRejectedValueOnce(new Error('local scope unsupported'));

        await expect(signOutSafely()).resolves.toEqual({ usedLocalFallback: true });
        expect(auth._removeSession).toHaveBeenCalledTimes(1);
    });

    test('resolves even when one local cache cannot be cleared (KEZEK-MOBILE-3)', async () => {
        ['kezek.offline.bookings.user-1', 'kezek_staff_selection_user-1', 'shift_offline_queue'].forEach((key) =>
            secureStore.set(key, 'sensitive'),
        );
        secureStore.set('shift_offline_queue', USER_1_LEGACY_QUEUE);
        auth.signOut.mockResolvedValue({ error: null });
        (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => {
            if (key === 'kezek_staff_selection_user-1') throw new Error('keystore unavailable');
            secureStore.delete(key);
        });

        await expect(signOutSafely()).resolves.toEqual({ usedLocalFallback: false });
        // The other stores were still cleared, and the query cache too.
        expect(secureStore.has('kezek.offline.bookings.user-1')).toBe(false);
        expect(secureStore.has('shift_offline_queue')).toBe(false);
        expect(queryClient.clear).toHaveBeenCalledTimes(1);
    });

    test('falls back when remote sign-out hangs', async () => {
        jest.useFakeTimers();
        auth.signOut
            .mockReturnValueOnce(new Promise(() => undefined))
            .mockResolvedValueOnce({ error: null });

        const result = signOutSafely();
        await jest.advanceTimersByTimeAsync(4000);

        await expect(result).resolves.toEqual({ usedLocalFallback: true });
        expect(auth.signOut).toHaveBeenLastCalledWith({ scope: 'local' });
        jest.useRealTimers();
    });
});

describe('sign-out confirmation (MOB-02)', () => {
    test('names unsent shift changes with the right Russian plural', () => {
        expect(signOutConfirmationText(0)).toEqual({ title: 'Выйти из аккаунта?', message: 'Записи и данные сохранятся. Чтобы увидеть их снова, нужно будет войти.', confirmLabel: 'Выйти' });
        const one = signOutConfirmationText(1);
        expect(one.confirmLabel).toBe('Выйти и удалить');
        expect(one.message).toContain('1 изменение смены ещё не отправлено на сервер. После выхода неотправленные изменения будут удалены');
        expect(signOutConfirmationText(3).message).toContain('3 изменения смены ещё не отправлены');
        expect(signOutConfirmationText(5).message).toContain('5 изменений смены ещё не отправлены');
        expect(signOutConfirmationText(12).message).toContain('12 изменений');
        expect(signOutConfirmationText(21).message).toContain('21 изменение смены ещё не отправлено');
    });

    test('the plural follows the language of t, not the Russian rules', () => {
        const en = createTranslate('en');
        // Russian rules would make 21 singular in English too.
        expect(signOutConfirmationText(21, en).message).toContain('21 shift changes have not been sent');
        expect(signOutConfirmationText(2, en).message).toContain('2 shift changes have not been sent');
        expect(signOutConfirmationText(1, en).message).toContain(
            '1 shift change has not been sent to the server yet. After signing out it will be deleted',
        );

        const ky = createTranslate('ky');
        expect(signOutConfirmationText(1, ky).message).toContain('1 смена өзгөртүүсү серверге али жөнөтүлө элек.');
        expect(signOutConfirmationText(21, ky).message).toContain('21 смена өзгөртүүсү серверге али жөнөтүлө элек.');
    });

    test('counts the person\'s own shift queues; an unreadable queue or an unknown person is unknown, not empty', async () => {
        const operation = { type: 'addItem', timestamp: '2026-11-18T10:00:00.000Z', data: {}, owner: { userId: 'user-1', staffId: 'staff-1' } };
        const owners = JSON.stringify([{ userId: 'user-1', staffId: 'staff-1', bizId: 'biz-1' }, { userId: 'user-2', staffId: 'staff-2', bizId: 'biz-1' }]);
        const store = new Map<string, string>([
            ['kezek.shift.owners', owners],
            ['kezek.shift.queue.user-1.biz-1.staff-1', JSON.stringify([operation, operation])],
            ['kezek.shift.queue.user-2.biz-1.staff-2', JSON.stringify([{ ...operation, owner: { userId: 'user-2', staffId: 'staff-2' } }])],
        ]);
        (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => store.get(key) ?? null);
        await expect(countPendingShiftOperations('user-1')).resolves.toBe(2);
        await expect(countPendingShiftOperations('user-3')).resolves.toBe(0);
        await expect(countPendingShiftOperations(undefined)).resolves.toBeNull();
        store.set('kezek.shift.queue.user-1.biz-1.staff-1', JSON.stringify([{ id: 'damaged' }]));
        await expect(countPendingShiftOperations('user-1')).resolves.toBeNull();
        (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('locked'));
        await expect(countPendingShiftOperations('user-1')).resolves.toBeNull();
        expect(signOutConfirmationText(null).confirmLabel).toBe('Выйти и удалить');
    });
});
