/**
 * Smoke test: SignInScreen
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { AppState, Linking } from 'react-native';

import { supabase } from '../../../lib/supabase';
import SignInScreen from '../../../screens/auth/SignInScreen';
import {
    exchangeViaMobileApi,
    handleDeepLinkAuth,
    getMobileApiUrl,
} from '../../../navigation/useRootNavigationSession';

const mockShowToast = jest.fn();
const mockExchangeViaMobileApi = jest.fn();
const mockGetMobileApiUrl = jest.fn(() => 'https://kezek.kg');
const mockCanOpenURL = jest.fn();
const mockOpenURL = jest.fn();
const mockOpenAuthSessionAsync = jest.fn();
const mockMaybeCompleteAuthSession = jest.fn();
const mockAppStateListeners = new Set<(state: string) => void>();
const mockTrackMobileEvent = jest.fn();
const mockLogDebug = jest.fn();

jest.mock('../../../lib/log', () => ({
    ...jest.requireActual('../../../lib/log'),
    logDebug: (...args: unknown[]) => mockLogDebug(...args),
}));

/** The Google funnel goes to the debug log: the analytics endpoint rejects these event types. */
function googleFunnelEvents(): string[] {
    return mockLogDebug.mock.calls
        .filter(([, message]) => message === 'Google auth funnel event')
        .map(([, , details]) => (details as { event: string }).event);
}

jest.mock('../../../contexts/ToastContext', () => ({
    useToast: () => ({
        showToast: mockShowToast,
    }),
}));

jest.mock('../../../navigation/useRootNavigationSession', () => ({
    exchangeViaMobileApi: (...args: unknown[]) => mockExchangeViaMobileApi(...args),
    getMobileApiUrl: () => mockGetMobileApiUrl(),
    handleDeepLinkAuth: jest.fn(),
    settleAuthCallbacks: jest.fn(async () => undefined),
}));

jest.mock('../../../lib/analytics', () => ({
    trackMobileEvent: (...args: unknown[]) => mockTrackMobileEvent(...args),
}));

function createResponse(payload: unknown, ok = true, status = 200): Response {
    return {
        ok,
        status,
        json: async () => payload,
        text: async () => JSON.stringify(payload),
    } as Response;
}

function emitAppState(state: 'active' | 'background' | 'inactive') {
    mockAppStateListeners.forEach((handler) => handler(state));
}

describe('SignInScreen', () => {
    const mockedSupabase = supabase as unknown as {
        auth: {
            getSession: jest.Mock;
            signInWithOAuth: jest.Mock;
        };
    };
    const mockedHandleDeepLinkAuth = handleDeepLinkAuth as unknown as jest.Mock;

    beforeEach(() => {
        jest.useRealTimers();
        mockShowToast.mockReset();
        mockExchangeViaMobileApi.mockReset();
        mockGetMobileApiUrl.mockReset();
        mockGetMobileApiUrl.mockReturnValue('https://kezek.kg');
        mockCanOpenURL.mockReset();
        mockCanOpenURL.mockResolvedValue(true);
        mockOpenURL.mockReset();
        mockOpenURL.mockResolvedValue(undefined);
        mockAppStateListeners.clear();
        mockOpenAuthSessionAsync.mockReset();
        mockOpenAuthSessionAsync.mockResolvedValue({
            type: 'cancel',
        });
        mockMaybeCompleteAuthSession.mockReset();
        mockTrackMobileEvent.mockReset();
        mockLogDebug.mockReset();

        jest
            .spyOn(AppState, 'addEventListener')
            .mockImplementation(
                (...args: Parameters<typeof AppState.addEventListener>) => {
                    const handler = args[1] as (state: string) => void;
                    mockAppStateListeners.add(handler);
                    return {
                        remove: () => {
                            mockAppStateListeners.delete(handler);
                        },
                    } as ReturnType<typeof AppState.addEventListener>;
                },
            );
        jest
            .spyOn(Linking, 'canOpenURL')
            .mockImplementation((...args: Parameters<typeof Linking.canOpenURL>) =>
                mockCanOpenURL(...args),
            );
        jest
            .spyOn(Linking, 'openURL')
            .mockImplementation((...args: Parameters<typeof Linking.openURL>) =>
                mockOpenURL(...args),
            );
        jest
            .spyOn(WebBrowser, 'openAuthSessionAsync')
            .mockImplementation(
                (...args: Parameters<typeof WebBrowser.openAuthSessionAsync>) =>
                    mockOpenAuthSessionAsync(...args),
            );
        jest
            .spyOn(WebBrowser, 'maybeCompleteAuthSession')
            .mockImplementation(() => {
                mockMaybeCompleteAuthSession();
                return { type: 'failed' } as ReturnType<typeof WebBrowser.maybeCompleteAuthSession>;
            });

        (SecureStore.getItemAsync as jest.Mock).mockReset();
        (SecureStore.setItemAsync as jest.Mock).mockReset();
        (SecureStore.deleteItemAsync as jest.Mock).mockReset();
        (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
        (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
        (SecureStore.deleteItemAsync as jest.Mock).mockResolvedValue(undefined);

        mockedSupabase.auth.getSession.mockReset();
        mockedSupabase.auth.signInWithOAuth.mockReset();
        mockedSupabase.auth.getSession.mockResolvedValue({
            data: { session: null },
        });
        mockedSupabase.auth.signInWithOAuth.mockResolvedValue({
            data: {
                url: 'https://accounts.google.com/o/oauth2/v2/auth?state=test-state-1',
            },
            error: null,
        });
        mockedHandleDeepLinkAuth.mockReset();
        mockedHandleDeepLinkAuth.mockResolvedValue(true);

        const fetchMock = jest.fn();
        global.fetch = fetchMock as unknown as typeof fetch;
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('рендерится без ошибок', () => {
        render(<SignInScreen />);
        expect(screen.getByText('Вход в Kelchi')).toBeTruthy();
    });

    test('ui-level: client design §4.8 — title, one lead line, outline methods, the legal caption', () => {
        render(<SignInScreen />);

        expect(screen.getByRole('header', { name: 'Вход в Kelchi' })).toBeTruthy();
        expect(screen.getByText('Без пароля — через аккаунт, который у вас уже есть.')).toBeTruthy();
        // The divider and the session helper are gone.
        expect(screen.queryByText('Быстрые способы входа')).toBeNull();
        expect(screen.queryByText(/Мы восстановим сессию/i)).toBeNull();
        expect(screen.getByText('Продолжить с Google')).toBeTruthy();
        expect(screen.getByText('Продолжить с Telegram')).toBeTruthy();
        expect(screen.getByText('Продолжая, вы соглашаетесь с условиями и политикой конфиденциальности.')).toBeTruthy();
    });

    test('mobile smoke: успешный вход через Telegram', async () => {
        const fetchMock = global.fetch as unknown as jest.Mock;
        fetchMock
            .mockResolvedValueOnce(
                createResponse({
                    data: {
                        nonce: 'nonce-1',
                        botDeepLink: 'https://t.me/kezek_auth_bot?start=km1_nonce-1',
                    },
                }),
            )
            .mockResolvedValueOnce(
                createResponse({
                    data: {
                        status: 'approved',
                        exchangeCode: 'EXCH-1',
                    },
                }),
            );

        mockedSupabase.auth.getSession.mockResolvedValue({
            data: { session: { access_token: 'access', refresh_token: 'refresh' } },
        });

        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Telegram/i));

        await waitFor(() => {
            expect(mockOpenURL).toHaveBeenCalledWith(
                'tg://resolve?domain=kezek_auth_bot&start=km1_nonce-1',
            );
        });

        await waitFor(() => {
            expect(mockExchangeViaMobileApi).toHaveBeenCalledWith(
                'EXCH-1',
                'https://kezek.kg',
                expect.stringMatching(/^[a-f0-9]{64}$/),
            );
        });

        expect(exchangeViaMobileApi).toBeDefined();
        expect(getMobileApiUrl).toBeDefined();
        expect(mockShowToast).toHaveBeenCalled();
    });

    test('mobile smoke: cancel/timeout переводит flow в истекший', async () => {
        const fetchMock = global.fetch as unknown as jest.Mock;
        fetchMock
            .mockResolvedValueOnce(
                createResponse({
                    data: {
                        nonce: 'nonce-2',
                        botDeepLink: 'https://t.me/kezek_auth_bot?start=km1_nonce-2',
                    },
                }),
            )
            .mockResolvedValueOnce(
                createResponse({
                    data: {
                        status: 'failed',
                    },
                }),
            );

        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Telegram/i));

        await waitFor(() => {
            expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'info');
        });

        expect(screen.queryByText(/Открыть Telegram снова/i)).toBeNull();
        expect(screen.queryByText(/^Отмена$/)).toBeNull();
        // A failed Telegram flow is one danger banner above the methods; the buttons stay usable (§4.8).
        const banner = await screen.findByTestId('sign-in-error');
        expect(banner).toBeTruthy();
        expect(screen.getByTestId('sign-in-google').props.accessibilityState).toMatchObject({ disabled: false });
    });

    test('mobile smoke: после возврата из фона flow корректно завершается по timeout', async () => {
        jest.useFakeTimers();
        let now = 10_000;
        const dateNowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);

        const fetchMock = global.fetch as unknown as jest.Mock;
        fetchMock
            .mockResolvedValueOnce(
                createResponse({
                    data: {
                        nonce: 'nonce-3',
                        botDeepLink: 'https://t.me/kezek_auth_bot?start=km1_nonce-3',
                    },
                }),
            )
            .mockResolvedValueOnce(
                createResponse({
                    data: {
                        status: 'pending',
                    },
                }),
            );

        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Telegram/i));

        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledWith(
                'https://kezek.kg/api/auth/telegram/mobile/status?nonce=nonce-3',
                expect.objectContaining({ signal: expect.any(Object) }),
            );
        });

        act(() => {
            emitAppState('background');
        });

        now += 3 * 60 * 1000 + 1;

        await act(async () => {
            emitAppState('active');
        });

        await waitFor(() => {
            expect(screen.queryByText(/Открыть Telegram снова/i)).toBeNull();
        });

        await act(async () => {
            jest.advanceTimersByTime(2600);
        });

        dateNowSpy.mockRestore();
    });
    test('fails closed without legacy token bridge when mobile start returns 503', async () => {
        const fetchMock = global.fetch as unknown as jest.Mock;
        fetchMock.mockResolvedValueOnce(
            createResponse(
                {
                    ok: false,
                    error: 'service_unavailable',
                    message: 'Telegram mobile deep-link auth is disabled by feature flag',
                },
                false,
                503,
            ),
        );

        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Telegram/i));

        await waitFor(() => {
            expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error');
            expect(mockOpenURL).not.toHaveBeenCalled();
        });
    });

    test('google integration: happy-path OAuth success establishes session', async () => {
        // The exchange stores the session before it answers: one look is enough.
        mockedHandleDeepLinkAuth.mockImplementationOnce(async () => {
            mockedSupabase.auth.getSession.mockResolvedValue({
                data: { session: { access_token: 'access', refresh_token: 'refresh' } },
            });
            return true;
        });

        mockOpenAuthSessionAsync.mockResolvedValueOnce({
            type: 'success',
            url: 'kezek://auth/callback?code=oauth-code&state=test-state-1',
        });

        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Google/i));

        await waitFor(() => {
            expect(mockedSupabase.auth.signInWithOAuth).toHaveBeenCalledWith({
                provider: 'google',
                options: {
                    redirectTo: 'kezek://auth/callback',
                    skipBrowserRedirect: true,
                },
            });
        });

        await waitFor(() => {
            expect(mockedHandleDeepLinkAuth).toHaveBeenCalledWith(
                'kezek://auth/callback?code=oauth-code&state=test-state-1',
                'https://kezek.kg',
            );
        });

        await waitFor(() => {
            expect(mockShowToast).toHaveBeenCalledWith('Вход выполнен успешно', 'success');
        });

        expect(googleFunnelEvents()).toEqual(
            expect.arrayContaining([
                'mobile_google_login_started',
                'mobile_google_login_callback_received',
                'mobile_google_login_success',
            ]),
        );
        expect(mockTrackMobileEvent).not.toHaveBeenCalled();
    });

    test('google integration: cancel scenario shows info toast and cancelled metric', async () => {
        mockOpenAuthSessionAsync.mockResolvedValueOnce({
            type: 'cancel',
        });

        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Google/i));

        await waitFor(() => {
            expect(mockShowToast).toHaveBeenCalledWith('Вход отменён', 'info');
        });

        expect(googleFunnelEvents()).toContain('mobile_google_login_cancelled');
        expect(mockTrackMobileEvent).not.toHaveBeenCalled();
    });

    test('ui-level: Google auth status is announced while the external flow opens', async () => {
        mockOpenAuthSessionAsync.mockImplementationOnce(
            () => new Promise(() => undefined),
        );

        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Google/i));

        await waitFor(() => {
            const status = screen.getByText('Открываем вход через Google');
            expect(status.props.accessibilityLiveRegion).toBe('polite');
            expect(status.props.accessibilityRole).toBe('text');
        });
    });

    test('Google failure never discovers a global pending exchange', async () => {
        mockedSupabase.auth.getSession.mockResolvedValue({ data: { session: null } });
        mockOpenAuthSessionAsync.mockResolvedValueOnce({ type: 'success', url: 'kezek://auth/callback?code=missing-session&state=test-state-1' });
        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Google/i));
        await waitFor(() => expect(mockedHandleDeepLinkAuth).toHaveBeenCalled());
        await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.stringContaining('Не удалось завершить вход'), 'info'), { timeout: 2000 });
        expect(global.fetch).not.toHaveBeenCalled();
        expect(mockExchangeViaMobileApi).not.toHaveBeenCalled();
    });

    test('google integration: repeated callback with same url is idempotent', async () => {
        mockedSupabase.auth.getSession.mockResolvedValue({
            data: { session: { access_token: 'access', refresh_token: 'refresh' } },
        });

        mockOpenAuthSessionAsync.mockResolvedValueOnce({
            type: 'success',
            url: 'kezek://auth/callback?code=oauth-code&state=test-state-1',
        });

        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Google/i));

        await waitFor(() => {
            expect(mockedHandleDeepLinkAuth).toHaveBeenCalledTimes(1);
        });

        await waitFor(() => {
            expect(mockShowToast).toHaveBeenCalledWith('Вход выполнен успешно', 'success');
        });

        expect(googleFunnelEvents().filter((event) => event === 'mobile_google_login_success')).toHaveLength(1);
    });

    test('ui-level: telegram pending status is announced for accessibility', async () => {
        const fetchMock = global.fetch as unknown as jest.Mock;
        fetchMock
            .mockResolvedValueOnce(
                createResponse({
                    data: {
                        nonce: 'nonce-a11y',
                        botDeepLink: 'https://t.me/kezek_auth_bot?start=km1_nonce-a11y',
                    },
                }),
            )
            .mockResolvedValueOnce(
                createResponse({
                    data: {
                        status: 'pending',
                    },
                }),
            );

        render(<SignInScreen />);
        fireEvent.press(screen.getByText(/Telegram/i));

        await waitFor(() => {
            const status = screen.getByText('Ждём подтверждения в Telegram…');
            expect(status.props.accessibilityLiveRegion).toBe('polite');
            expect(status.props.accessibilityRole).toBe('text');
        });
    });

    test('the legal caption opens the terms and the privacy pages of the website', async () => {
        render(<SignInScreen />);

        fireEvent.press(screen.getByTestId('sign-in-terms'));
        await waitFor(() => expect(mockOpenURL).toHaveBeenCalledWith(expect.stringMatching(/\/terms\?lang=ru$/)));
        fireEvent.press(screen.getByTestId('sign-in-privacy'));
        await waitFor(() => expect(mockOpenURL).toHaveBeenCalledWith(expect.stringMatching(/\/privacy\?lang=ru$/)));
    });
});
