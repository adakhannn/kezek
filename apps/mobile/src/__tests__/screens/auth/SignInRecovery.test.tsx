/**
 * Recovery of a Google or Telegram sign-in that did not end in the window that began it (audit M21):
 * the browser was closed, the app was in the background or was restarted.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { AppState } from 'react-native';

import { GOOGLE_ACTIVE_FLOW_STORAGE_KEY, TELEGRAM_ACTIVE_FLOW_STORAGE_KEY } from '../../../lib/authStorageKeys';
import { supabase } from '../../../lib/supabase';
import { exchangeViaMobileApi, settleAuthCallbacks } from '../../../navigation/useRootNavigationSession';
import SignInScreen from '../../../screens/auth/SignInScreen';

const mockShowToast = jest.fn();
jest.mock('../../../contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.mock('../../../navigation/useRootNavigationSession', () => ({
    exchangeViaMobileApi: jest.fn(),
    getMobileApiUrl: () => 'https://kezek.test',
    handleDeepLinkAuth: jest.fn(async () => true),
    settleAuthCallbacks: jest.fn(async () => undefined),
}));

const auth = supabase.auth as unknown as { getSession: jest.Mock; signInWithOAuth: jest.Mock; onAuthStateChange: jest.Mock };
const settle = settleAuthCallbacks as jest.Mock;
const exchange = exchangeViaMobileApi as jest.Mock;
const fetchMock = jest.fn();
const stored = new Map<string, string>();
const appStateListeners = new Set<(state: string) => void>();
const authListeners = new Set<(event: string, session: unknown) => void>();
const SESSION = { access_token: 'access', user: { id: 'user-1' } };
const VERIFIER = 'a'.repeat(64);
const SIGNED_IN = ['Вход выполнен успешно', 'success'] as const;

let session: unknown;
const signIn = () => {
    session = SESSION;
    [...authListeners].forEach((listener) => listener('SIGNED_IN', SESSION));
};
const activate = () => act(async () => { appStateListeners.forEach((listener) => listener('background')); appStateListeners.forEach((listener) => listener('active')); });
const status = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data }), text: async () => '' });
const telegramFlow = (startedAt: number) => JSON.stringify({
    nonce: 'nonce-1', codeVerifier: VERIFIER, botDeepLink: 'https://t.me/kezek_auth_bot?start=km1_nonce-1', startedAt,
});

beforeEach(() => {
    session = null;
    stored.clear();
    appStateListeners.clear();
    authListeners.clear();
    mockShowToast.mockReset();
    settle.mockReset().mockResolvedValue(undefined);
    exchange.mockReset().mockImplementation(async () => { session = SESSION; });
    fetchMock.mockReset().mockResolvedValue(status({ status: 'pending' }));
    global.fetch = fetchMock as unknown as typeof fetch;
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => stored.get(key) ?? null);
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => { stored.set(key, value); });
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => { stored.delete(key); });
    auth.getSession.mockReset().mockImplementation(async () => ({ data: { session }, error: null }));
    auth.signInWithOAuth.mockReset().mockResolvedValue({ data: { url: 'https://accounts.google.com/o/oauth2/v2/auth?state=s-1' }, error: null });
    auth.onAuthStateChange.mockReset().mockImplementation((listener: (event: string, next: unknown) => void) => {
        authListeners.add(listener);
        return { data: { subscription: { unsubscribe: () => authListeners.delete(listener) } } };
    });
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
        appStateListeners.add(listener);
        return { remove: () => appStateListeners.delete(listener) };
    }) as unknown as typeof AppState.addEventListener);
    jest.spyOn(WebBrowser, 'openAuthSessionAsync').mockResolvedValue({ type: 'dismiss' } as never);
});

afterEach(() => jest.restoreAllMocks());

describe('Google', () => {
    const start = () => {
        render(<SignInScreen />);
        fireEvent.press(screen.getByText('Продолжить с Google'));
    };

    test('the browser closed before its link reached the app: the auth event ends the wait', async () => {
        start();
        await waitFor(() => expect(authListeners.size).toBe(1));
        await act(async () => signIn());

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(...SIGNED_IN));
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(authListeners.size).toBe(0);
        expect(stored.has(GOOGLE_ACTIVE_FLOW_STORAGE_KEY)).toBe(false);
    });

    test('the link is still being exchanged by the app when the browser closes: a slow exchange is waited for', async () => {
        let finish!: () => void;
        settle.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
        start();
        await waitFor(() => expect(settle).toHaveBeenCalled());
        expect(mockShowToast).not.toHaveBeenCalled();
        await act(async () => { session = SESSION; finish(); });

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(...SIGNED_IN));
    });

    test('the browser closed without a sign-in: said once, the button works again', async () => {
        start();

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('Окно входа закрыто'), 'info'), { timeout: 3000 });
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(stored.has(GOOGLE_ACTIVE_FLOW_STORAGE_KEY)).toBe(false);
        await waitFor(() => expect(screen.getByTestId('sign-in-google').props.accessibilityState).toMatchObject({ disabled: false }));
    });

    test('the app was restarted during the sign-in and the session is there', async () => {
        stored.set(GOOGLE_ACTIVE_FLOW_STORAGE_KEY, JSON.stringify({ startedAt: Date.now() - 1000 }));
        session = SESSION;
        render(<SignInScreen />);

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(...SIGNED_IN));
        expect(stored.has(GOOGLE_ACTIVE_FLOW_STORAGE_KEY)).toBe(false);
    });

    test.each([
        ['too old', () => JSON.stringify({ startedAt: Date.now() - 24 * 60 * 60 * 1000 })],
        ['damaged', () => '{broken'],
    ])('a saved sign-in that is %s is forgotten without a word', async (_name, saved) => {
        stored.set(GOOGLE_ACTIVE_FLOW_STORAGE_KEY, saved());
        session = SESSION;
        render(<SignInScreen />);

        await waitFor(() => expect(stored.has(GOOGLE_ACTIVE_FLOW_STORAGE_KEY)).toBe(false));
        await act(async () => undefined);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    test('back in the app with the browser still open: the session is found and said once', async () => {
        (WebBrowser.openAuthSessionAsync as jest.Mock).mockReturnValue(new Promise(() => undefined));
        start();
        await waitFor(() => expect(WebBrowser.openAuthSessionAsync).toHaveBeenCalled());
        session = SESSION;
        await activate();

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(...SIGNED_IN));
        await activate();
        expect(mockShowToast).toHaveBeenCalledTimes(1);
    });
});

describe('Telegram', () => {
    test('the app was restarted while waiting: the saved request goes on and signs in with its own proof', async () => {
        stored.set(TELEGRAM_ACTIVE_FLOW_STORAGE_KEY, telegramFlow(Date.now() - 1000));
        fetchMock.mockResolvedValue(status({ status: 'approved', exchangeCode: 'EXCH-1' }));
        render(<SignInScreen />);

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Подтверждено', 'success'));
        expect(fetchMock.mock.calls[0][0]).toBe('https://kezek.test/api/auth/telegram/mobile/status?nonce=nonce-1');
        expect(exchange).toHaveBeenCalledTimes(1);
        expect(exchange).toHaveBeenCalledWith('EXCH-1', 'https://kezek.test', VERIFIER);
        // The exchange has stored the session: one look at it, no polling (audit M9).
        expect(auth.getSession).toHaveBeenCalledTimes(1);
        expect(stored.has(TELEGRAM_ACTIVE_FLOW_STORAGE_KEY)).toBe(false);
    });

    test.each([
        ['too old', () => telegramFlow(Date.now() - 60 * 60 * 1000)],
        ['without its proof', () => JSON.stringify({ nonce: 'nonce-1', botDeepLink: 'https://t.me/x', startedAt: Date.now() })],
    ])('a saved request that is %s is forgotten and never asked about', async (_name, saved) => {
        stored.set(TELEGRAM_ACTIVE_FLOW_STORAGE_KEY, saved());
        render(<SignInScreen />);

        await waitFor(() => expect(stored.has(TELEGRAM_ACTIVE_FLOW_STORAGE_KEY)).toBe(false));
        await act(async () => undefined);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(exchange).not.toHaveBeenCalled();
    });

    test('back from Telegram while a check is on its way: the check is not doubled, the code is used once', async () => {
        let answer!: (value: unknown) => void;
        fetchMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        stored.set(TELEGRAM_ACTIVE_FLOW_STORAGE_KEY, telegramFlow(Date.now() - 1000));
        render(<SignInScreen />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        await activate();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        await act(async () => answer(status({ status: 'approved', exchangeCode: 'EXCH-1' })));

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Подтверждено', 'success'));
        expect(exchange).toHaveBeenCalledTimes(1);
    });

    test('approved, but no session on the phone: an error, and the request is not kept', async () => {
        stored.set(TELEGRAM_ACTIVE_FLOW_STORAGE_KEY, telegramFlow(Date.now() - 1000));
        fetchMock.mockResolvedValue(status({ status: 'approved', exchangeCode: 'EXCH-1' }));
        exchange.mockResolvedValue(undefined);
        render(<SignInScreen />);

        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Не удалось завершить вход. Попробуйте снова.', 'error'));
        expect(await screen.findByTestId('sign-in-error')).toBeTruthy();
        expect(stored.has(TELEGRAM_ACTIVE_FLOW_STORAGE_KEY)).toBe(false);
    });
});
