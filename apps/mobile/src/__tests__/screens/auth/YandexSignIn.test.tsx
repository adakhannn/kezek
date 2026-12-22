/** Yandex sign-in on the sign-in screen (audit U3). */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';

import { YANDEX_ACTIVE_FLOW_STORAGE_KEY } from '../../../lib/authStorageKeys';
import { supabase } from '../../../lib/supabase';
import { reportYandexRefusal, takeYandexRefusal } from '../../../lib/yandexSignIn';
import { handleDeepLinkAuth } from '../../../navigation/useRootNavigationSession';
import SignInScreen from '../../../screens/auth/SignInScreen';

const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.mock('../../../navigation/useRootNavigationSession', () => ({
    exchangeViaMobileApi: jest.fn(),
    getMobileApiUrl: () => 'https://kezek.test',
    handleDeepLinkAuth: jest.fn(),
    settleAuthCallbacks: jest.fn(async () => undefined),
}));

const auth = supabase.auth as unknown as { getSession: jest.Mock; onAuthStateChange: jest.Mock };
const deepLink = handleDeepLinkAuth as jest.Mock;
const stored = new Map<string, string>();
let session: unknown;
let openBrowser: jest.SpyInstance;

beforeEach(() => {
    session = null;
    stored.clear();
    takeYandexRefusal();
    mockShowToast.mockReset();
    deepLink.mockReset().mockImplementation(async () => { session = { user: { id: 'user-1' } }; return true; });
    auth.getSession.mockReset().mockImplementation(async () => ({ data: { session }, error: null }));
    auth.onAuthStateChange.mockReset().mockReturnValue({ data: { subscription: { unsubscribe: jest.fn() } } });
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => stored.get(key) ?? null);
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => { stored.set(key, value); });
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => { stored.delete(key); });
    openBrowser = jest.spyOn(WebBrowser, 'openAuthSessionAsync');
    openBrowser.mockReset(); // an answer nobody took must not reach the next test
});

const press = async () => {
    render(<SignInScreen />);
    await act(async () => { fireEvent.press(screen.getByTestId('sign-in-yandex')); });
};

test('opens the site with the challenge only, and signs in with the returned link', async () => {
    let keptWhileOpen: string | undefined;
    openBrowser.mockImplementation(async () => {
        keptWhileOpen = stored.get(YANDEX_ACTIVE_FLOW_STORAGE_KEY);
        return { type: 'success', url: 'kezek://auth/yandex?code=grant' };
    });
    await press();
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Вход выполнен успешно', 'success'));
    const [url, returnUrl] = openBrowser.mock.calls[0];
    expect(url).toMatch(/^https:\/\/kezek\.test\/api\/auth\/yandex\/start\?app_challenge=/);
    expect(returnUrl).toBe('kezek://auth/yandex');
    // Kept for a restart while the browser is open; the secret itself never goes into the address.
    const { codeVerifier } = JSON.parse(keptWhileOpen as string);
    expect(url).not.toContain(codeVerifier);
    expect(deepLink).toHaveBeenCalledWith('kezek://auth/yandex?code=grant', 'https://kezek.test');
    expect(stored.has(YANDEX_ACTIVE_FLOW_STORAGE_KEY)).toBe(false);
});

test.each([
    ['access_denied', 'Вход отменён', 'info'],
    ['email_taken', 'Аккаунт с этой почтой уже есть, но почта в нём не подтверждена. Войдите тем способом, которым регистрировались.', 'error'],
    ['yandex_unavailable', 'Вход через Яндекс временно недоступен. Выберите другой способ.', 'error'],
    ['anything_new', 'Не удалось войти через Яндекс. Попробуйте снова.', 'error'],
])('the answer %s is said in words', async (error, text, tone) => {
    openBrowser.mockResolvedValue({ type: 'success', url: `kezek://auth/yandex?error=${error}` });
    await press();
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(text, tone));
    expect(deepLink).not.toHaveBeenCalled();
});

test('a closed window is a cancelled sign-in, unless the session came another way', async () => {
    openBrowser.mockResolvedValueOnce({ type: 'cancel' });
    await press();
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Вход отменён', 'info'));

    openBrowser.mockImplementationOnce(async () => { session = { user: { id: 'user-1' } }; return { type: 'dismiss' }; });
    // The toast comes before the button is free again: a press in between is ignored.
    await waitFor(() => expect(screen.getByTestId('sign-in-yandex').props.accessibilityState?.disabled).toBe(false));
    await act(async () => { fireEvent.press(screen.getByTestId('sign-in-yandex')); });
    await waitFor(() => expect(mockShowToast).toHaveBeenLastCalledWith('Вход выполнен успешно', 'success'));
});

test('a refusal that reached only the root listener is said instead of «Вход отменён»', async () => {
    openBrowser.mockImplementationOnce(async () => { reportYandexRefusal('yandex_unavailable'); return { type: 'dismiss' }; });
    await press();
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Вход через Яндекс временно недоступен. Выберите другой способ.', 'error'));
    expect(mockShowToast).toHaveBeenCalledTimes(1);
});

test('after a restart the refusal is said once, before or after the screen opens', async () => {
    reportYandexRefusal('yandex_unavailable');
    const view = render(<SignInScreen />);
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledTimes(1));
    act(() => reportYandexRefusal('failed'));
    await waitFor(() => expect(mockShowToast).toHaveBeenLastCalledWith('Не удалось войти через Яндекс. Попробуйте снова.', 'error'));
    view.unmount();
    render(<SignInScreen />);
    await act(async () => undefined);
    expect(mockShowToast).toHaveBeenCalledTimes(2);
});

test('a late refusal keeps the secret for the real link, and an old one is not said', async () => {
    stored.set(YANDEX_ACTIVE_FLOW_STORAGE_KEY, 'kept');
    reportYandexRefusal('failed');
    const view = render(<SignInScreen />);
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledTimes(1));
    expect(stored.has(YANDEX_ACTIVE_FLOW_STORAGE_KEY)).toBe(true);
    view.unmount();
    reportYandexRefusal('failed');
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60 * 1000);
    render(<SignInScreen />);
    await act(async () => undefined);
    now.mockRestore();
    expect(mockShowToast).toHaveBeenCalledTimes(1);
});
