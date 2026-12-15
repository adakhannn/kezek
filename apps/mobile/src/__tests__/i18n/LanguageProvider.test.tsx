/**
 * Mobile i18n: LanguageProvider, t() and the language switcher.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { getLocales } from 'expo-localization';
import * as SecureStore from 'expo-secure-store';

import { LanguageRow, LanguageSwitcher } from '../../components/LanguageSwitcher';
import { createTranslate, LanguageProvider, translate, useLanguage, type MobileI18nKey } from '../../i18n';
import { en } from '../../i18n/dictionaries/en';
import { ky } from '../../i18n/dictionaries/ky';
import { ru } from '../../i18n/dictionaries/ru';
import { getRequestLocale, setRequestLocale } from '../../i18n/locale';
import { ACCOUNT_LOCALE_STORAGE_KEY, LOCALE_STORAGE_KEY, readStoredChoice } from '../../i18n/localeStorage';
import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

const mockedApiRequest = apiRequest as jest.Mock;
const mockedAuth = supabase.auth as unknown as { getSession: jest.Mock; onAuthStateChange: jest.Mock };

function Probe() {
    const { locale, t } = useLanguage();
    return (
        <>
            <Text testID="locale">{locale}</Text>
            <Text testID="title">{t('auth.whatsapp.title')}</Text>
            <Text testID="param">{t('auth.whatsapp.resendIn', { seconds: 42 })}</Text>
            <Text testID="t-locale">{t.locale}</Text>
        </>
    );
}

function Ready() {
    return <Text testID="ready">{String(useLanguage().ready)}</Text>;
}

function textOf(testID: string): string {
    const children: unknown = screen.getByTestId(testID).props.children;
    return Array.isArray(children) ? children.join('') : String(children);
}

function renderProvider() {
    return render(
        <LanguageProvider>
            <Probe />
            <LanguageSwitcher />
        </LanguageProvider>,
    );
}

/** A SecureStore that keeps what is written, so a second render is the next start of the app. */
function deviceStore(initial: Record<string, string> = {}) {
    const store = new Map(Object.entries(initial));
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => store.get(key) ?? null);
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => void store.set(key, value));
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => void store.delete(key));
    return store;
}

const choice = (locale: string, owner: string | null, sent: boolean) => JSON.stringify({ locale, owner, sent });

function phoneSpeaks(...codes: string[]) {
    (getLocales as jest.Mock).mockReturnValue(codes.map((languageCode) => ({ languageCode, languageTag: languageCode })));
}

function signedIn(signedInNow: boolean, userId = 'user-1') {
    mockedAuth.getSession.mockResolvedValue({
        data: { session: signedInNow ? { access_token: 'token', user: { id: userId } } : null },
        error: null,
    });
}

/**
 * Captures the onAuthStateChange callback. `auth('SIGNED_IN')` signs user-1 in, `auth('SIGNED_OUT')`
 * out, and lets the sync run (fake timers).
 */
function captureAuth() {
    let onAuth: (event: string, session: unknown) => void = () => {};
    mockedAuth.onAuthStateChange.mockImplementation((callback) => {
        onAuth = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
    });
    return async (event: 'SIGNED_IN' | 'SIGNED_OUT' | 'INITIAL_SESSION', userId = 'user-1') => {
        const signingIn = event !== 'SIGNED_OUT';
        signedIn(signingIn, userId);
        await act(async () => {
            onAuth(event, signingIn ? { access_token: 'token', user: { id: userId } } : null);
            await jest.runAllTimersAsync();
        });
    };
}

let foreground: jest.SpyInstance | undefined;

/** Returns the app to the foreground, as AppState reports it. */
function captureForeground() {
    const onChange: ((state: string) => void)[] = [];
    foreground = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => {
        onChange.push(callback as (state: string) => void);
        return { remove: jest.fn() } as never;
    });
    return async () => {
        await act(async () => {
            onChange.forEach((callback) => { callback('background'); callback('active'); });
            await jest.runAllTimersAsync();
        });
    };
}

async function settle() {
    await act(async () => {
        await jest.runAllTimersAsync();
    });
}

/** Opens the language list and picks one. */
function pick(code: 'ky' | 'ru' | 'en') {
    fireEvent.press(screen.getByTestId('language-switcher'));
    fireEvent.press(screen.getByTestId(`language-option-${code}`));
}

async function press(code: 'ky' | 'ru' | 'en') {
    pick(code);
    await settle();
}

function profileHas(locale: string | null, error: unknown = null) {
    const maybeSingle = jest.fn().mockResolvedValue({ data: error ? null : { preferred_locale: locale }, error });
    (supabase.from as jest.Mock).mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }) });
    return maybeSingle;
}

/** The languages POST /api/profile/locale received, in order. */
function profileLocales(): string[] {
    return mockedApiRequest.mock.calls.map(([, init]) => JSON.parse(init.body).locale);
}

describe('mobile i18n', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        setRequestLocale('ru');
        (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
        (SecureStore.setItemAsync as jest.Mock).mockResolvedValue(undefined);
        (SecureStore.deleteItemAsync as jest.Mock).mockResolvedValue(undefined);
        // No phone language the app speaks: the Russian on the screen is the fallback.
        phoneSpeaks('de');
        mockedApiRequest.mockResolvedValue({ ok: true });
        mockedAuth.onAuthStateChange.mockImplementation(() => ({ data: { subscription: { unsubscribe: jest.fn() } } }));
        signedIn(false);
        profileHas(null);
    });

    test('the dictionaries have the same keys and {placeholders} in ru, ky and en', () => {
        const names = (text: string) => (text.match(/\{[a-zA-Z0-9_]+\}/g) ?? []).sort().join();
        for (const dictionary of [ky, en]) {
            expect(Object.keys(dictionary).sort()).toEqual(Object.keys(ru).sort());
            for (const key of Object.keys(ru) as MobileI18nKey[]) {
                expect([key, names(dictionary[key])]).toEqual([key, names(ru[key])]);
            }
        }
    });

    test('t() replaces every {placeholder}, falls back to Russian, then to the fallback and the key', () => {
        expect(translate('ky', 'auth.whatsapp.codeSentTo', { phone: '+996555' })).toBe('Код жөнөтүлдү: +996555');
        expect(translate('en', 'auth.whatsapp.resendIn', 'ignored', { seconds: 5 })).toBe('Resend (5s)');
        expect(translate('ru', 'auth.verify.title')).toBe('Подтверждение');
        const unknown = 'auth.notAKey' as MobileI18nKey;
        expect(translate('ky', unknown, 'Запасной текст')).toBe('Запасной текст');
        expect(translate('en', unknown)).toBe('auth.notAKey');
    });

    test('t() fills the placeholders in one pass: a {placeholder} inside a value stays as it is', () => {
        // The client is listed before the service, so a second pass would replace its name.
        expect(translate('en', 'staff.shiftQuick.reviewLine', {
            client: '{service}',
            service: 'Haircut',
            amount: '800 KGS',
            consumables: '{amount}',
        })).toBe('{service} · Haircut · 800 KGS · consumables {amount}');
        expect(translate('en', 'auth.whatsapp.codeSentTo', { phone: '$& $1' })).toBe('Code sent to $& $1');
        expect(translate('en', 'auth.whatsapp.codeSentTo', { other: 'x' })).toBe('Code sent to {phone}');
    });

    test('t carries its language as t.locale, also from the provider', async () => {
        expect((['ru', 'ky', 'en'] as const).map((locale) => createTranslate(locale).locale)).toEqual(['ru', 'ky', 'en']);
        (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('ky');
        renderProvider();
        await waitFor(() => expect(textOf('t-locale')).toBe('ky'));
    });

    test('a stored choice is read in both forms; no choice, garbage and a locked store are none', async () => {
        const getItem = SecureStore.getItemAsync as jest.Mock;
        const read = async (value: string | null) => {
            getItem.mockResolvedValueOnce(value);
            return readStoredChoice();
        };
        // Before owners were kept: the bare language.
        await expect(read('ru')).resolves.toEqual({ locale: 'ru', owner: null, sent: false });
        await expect(read(choice('ky', 'user-a', true))).resolves.toEqual({ locale: 'ky', owner: 'user-a', sent: true });
        await expect(read(choice('ky', null, false))).resolves.toEqual({ locale: 'ky', owner: null, sent: false });
        for (const none of [null, 'de', '{"locale":"de"}', '{broken']) await expect(read(none)).resolves.toBeNull();
        getItem.mockRejectedValueOnce(new Error('locked'));
        await expect(readStoredChoice()).resolves.toBeNull();
    });

    test('outside the provider the app is Russian', () => {
        render(<Probe />);
        expect(textOf('locale')).toBe('ru');
        expect(textOf('title')).toBe('Вход через WhatsApp');
        expect(textOf('param')).toBe('Отправить снова (42с)');
        expect(textOf('t-locale')).toBe('ru');
    });

    test('the default is Russian when nothing is stored, and the request header says ru', async () => {
        renderProvider();
        await waitFor(() => expect(SecureStore.getItemAsync).toHaveBeenCalledWith(LOCALE_STORAGE_KEY));
        expect(textOf('locale')).toBe('ru');
        expect(getRequestLocale()).toBe('ru');
    });

    test('a stored language is shown, sent to the API, and an unknown stored value is ignored', async () => {
        (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('ky');
        const { unmount } = renderProvider();
        await waitFor(() => expect(textOf('locale')).toBe('ky'));
        expect(textOf('title')).toBe('WhatsApp аркылуу кирүү');
        expect(getRequestLocale()).toBe('ky');
        unmount();

        setRequestLocale('ru');
        (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('de');
        renderProvider();
        await waitFor(() => expect(SecureStore.getItemAsync).toHaveBeenCalledWith(ACCOUNT_LOCALE_STORAGE_KEY));
        expect(textOf('locale')).toBe('ru');
    });

    test('the first start opens in the first phone language the app speaks, which is nobody\'s choice', async () => {
        const store = deviceStore();
        phoneSpeaks('de', 'ky', 'en');
        const { unmount } = renderProvider();
        await waitFor(() => expect(textOf('locale')).toBe('ky'));
        expect(getRequestLocale()).toBe('ky');
        expect(store.size).toBe(0);
        unmount();

        phoneSpeaks('de', 'fr');
        const second = renderProvider();
        await waitFor(() => expect(textOf('locale')).toBe('ru'));
        second.unmount();

        (getLocales as jest.Mock).mockImplementation(() => { throw new Error('no native module'); });
        renderProvider();
        await act(async () => { await Promise.resolve(); });
        expect(textOf('locale')).toBe('ru');
    });

    test('a build without the native part of expo-localization starts in Russian and does not load the package', async () => {
        deviceStore();
        phoneSpeaks('ky');
        (getLocales as jest.Mock).mockClear();
        (requireOptionalNativeModule as jest.Mock).mockReturnValueOnce(null);
        render(<LanguageProvider><Probe /><Ready /></LanguageProvider>);
        await waitFor(() => expect(textOf('ready')).toBe('true'));
        expect(requireOptionalNativeModule).toHaveBeenCalledWith('ExpoLocalization');
        expect(getLocales).not.toHaveBeenCalled();
        expect(textOf('locale')).toBe('ru');
    });

    test.each([
        ['the choice', { [LOCALE_STORAGE_KEY]: 'ru', [ACCOUNT_LOCALE_STORAGE_KEY]: 'ky' }, 'ru'],
        ['the account language', { [ACCOUNT_LOCALE_STORAGE_KEY]: 'ky' }, 'ky'],
    ])('%s stored on the device wins over the phone language', async (_name, stored, expected) => {
        deviceStore(stored);
        phoneSpeaks('en');
        render(<LanguageProvider><Probe /><Ready /></LanguageProvider>);
        await waitFor(() => expect(textOf('ready')).toBe('true'));
        expect(textOf('locale')).toBe(expected);
    });

    test('the switcher changes the language, stores it, and marks the chosen option', async () => {
        renderProvider();
        await waitFor(() => expect(SecureStore.getItemAsync).toHaveBeenCalled());

        const button = screen.getByTestId('language-switcher');
        expect(button.props.accessibilityRole).toBe('button');
        expect(button.props.accessibilityLabel).toBe('Язык: Русский');
        fireEvent.press(button);
        // Each language by its own name, in the same order as on the website.
        expect(screen.getAllByRole('radio').map((row) => row.props.accessibilityLabel)).toEqual(['Кыргызча', 'Русский', 'English']);
        expect(screen.getByTestId('language-option-ru').props.accessibilityState).toMatchObject({ selected: true });
        fireEvent.press(screen.getByTestId('language-option-en'));

        expect(textOf('locale')).toBe('en');
        expect(textOf('title')).toBe('Sign in with WhatsApp');
        expect(screen.getByTestId('language-switcher').props.accessibilityLabel).toBe('Language: English');
        expect(SecureStore.setItemAsync).toHaveBeenCalledWith(LOCALE_STORAGE_KEY, choice('en', null, false));
        expect(getRequestLocale()).toBe('en');
    });

    test('the Profile row shows the language by its own name and opens the same list', async () => {
        render(<LanguageProvider><Probe /><LanguageRow /></LanguageProvider>);
        await waitFor(() => expect(SecureStore.getItemAsync).toHaveBeenCalled());
        fireEvent.press(screen.getByLabelText('Язык, Язык приложения и уведомлений, Русский'));
        fireEvent.press(screen.getByTestId('language-option-ky'));
        expect(textOf('locale')).toBe('ky');
        expect(screen.getByTestId('profile-language').props.accessibilityLabel).toContain('Кыргызча');
    });

    test('signed out, a language change is not sent to the profile', async () => {
        renderProvider();
        await waitFor(() => expect(SecureStore.getItemAsync).toHaveBeenCalled());
        pick('ky');
        await waitFor(() => expect(mockedAuth.getSession).toHaveBeenCalled());
        expect(mockedApiRequest).not.toHaveBeenCalled();
    });

    test('signed in, a language change is saved in the profile; a failure is ignored', async () => {
        signedIn(true);
        mockedApiRequest.mockRejectedValue(new Error('offline'));
        renderProvider();
        await waitFor(() => expect(SecureStore.getItemAsync).toHaveBeenCalled());

        pick('ky');

        await waitFor(() => expect(mockedApiRequest).toHaveBeenCalledWith('/profile/locale', {
            method: 'POST',
            body: JSON.stringify({ locale: 'ky' }),
        }));
        expect(textOf('locale')).toBe('ky');
    });

    test('after a sign-in, the stored language is saved once per user and language', async () => {
        jest.useFakeTimers();
        try {
            let onAuth: (event: string, session: unknown) => void = () => {};
            mockedAuth.onAuthStateChange.mockImplementation((callback) => {
                onAuth = callback;
                return { data: { subscription: { unsubscribe: jest.fn() } } };
            });
            (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('en');
            signedIn(true);
            renderProvider();
            await act(async () => {
                await Promise.resolve();
            });

            const session = { access_token: 'token', user: { id: 'user-1' } };
            await act(async () => {
                onAuth('INITIAL_SESSION', session);
                onAuth('SIGNED_IN', session);
                onAuth('SIGNED_IN', session);
                await jest.runAllTimersAsync();
            });

            expect(mockedApiRequest).toHaveBeenCalledTimes(1);
            expect(mockedApiRequest).toHaveBeenCalledWith('/profile/locale', {
                method: 'POST',
                body: JSON.stringify({ locale: 'en' }),
            });
        } finally {
            jest.useRealTimers();
        }
    });

    test('after a sign-in, the default Russian that nobody chose is not sent', async () => {
        jest.useFakeTimers();
        try {
            let onAuth: (event: string, session: unknown) => void = () => {};
            mockedAuth.onAuthStateChange.mockImplementation((callback) => {
                onAuth = callback;
                return { data: { subscription: { unsubscribe: jest.fn() } } };
            });
            signedIn(true);
            renderProvider();
            await act(async () => {
                onAuth('SIGNED_IN', { access_token: 'token', user: { id: 'user-1' } });
                await jest.runAllTimersAsync();
            });
            expect(mockedApiRequest).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });

    describe('the profile language after a sign-in', () => {
        beforeEach(() => {
            jest.useFakeTimers();
        });

        afterEach(() => {
            foreground?.mockRestore();
            foreground = undefined;
            jest.useRealTimers();
        });

        test('a new device without a choice shows the profile language, keeps it for the next start and sends nothing', async () => {
            const auth = captureAuth();
            const read = profileHas('ky');
            renderProvider();
            await settle();

            await auth('SIGNED_IN');
            await auth('SIGNED_IN');

            expect(textOf('locale')).toBe('ky');
            expect(getRequestLocale()).toBe('ky');
            // Not as a choice of this device.
            expect((SecureStore.setItemAsync as jest.Mock).mock.calls).toEqual([[ACCOUNT_LOCALE_STORAGE_KEY, 'ky']]);
            expect(read).toHaveBeenCalledTimes(1);
            expect(profileLocales()).toEqual([]);
        });

        test('the account language kept from the last run opens the app and is never sent to another profile', async () => {
            const auth = captureAuth();
            (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => (key === ACCOUNT_LOCALE_STORAGE_KEY ? 'ky' : null));
            renderProvider();
            await settle();
            expect(textOf('locale')).toBe('ky');

            profileHas('en');
            await auth('SIGNED_IN');

            expect(textOf('locale')).toBe('en');
            expect(profileLocales()).toEqual([]);
        });

        test('a language picked on this device wins over the profile, which is not read', async () => {
            const auth = captureAuth();
            const read = profileHas('ky');
            renderProvider();
            await settle();

            await press('en');
            await auth('SIGNED_IN');

            expect(read).not.toHaveBeenCalled();
            expect(textOf('locale')).toBe('en');
            expect(profileLocales()).toEqual(['en']);
        });

        test('a profile that cannot be read changes nothing', async () => {
            const auth = captureAuth();
            profileHas(null, { message: 'offline' });
            renderProvider();
            await settle();

            await auth('SIGNED_IN');

            expect(textOf('locale')).toBe('ru');
            expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
        });

        test('a profile that could not be read is asked again once per return to the app, then no more', async () => {
            const toForeground = captureForeground();
            const auth = captureAuth();
            const failing = profileHas(null, { message: 'offline' });
            renderProvider();
            await settle();
            await auth('SIGNED_IN');
            expect(failing).toHaveBeenCalledTimes(1);

            await toForeground();
            expect(failing).toHaveBeenCalledTimes(2);

            const read = profileHas('ky');
            await toForeground();
            await toForeground();
            expect(read).toHaveBeenCalledTimes(1);
            expect(textOf('locale')).toBe('ky');
        });

        test('one phone, two people: the choice of the first is not sent to the second, the screen keeps it', async () => {
            const store = deviceStore();
            const auth = captureAuth();
            renderProvider();
            await settle();
            await auth('SIGNED_IN', 'user-a');
            await press('ky');
            expect(profileLocales()).toEqual(['ky']);

            await auth('SIGNED_OUT');
            expect(textOf('locale')).toBe('ky');
            expect(Object.fromEntries(store)).toEqual({ [ACCOUNT_LOCALE_STORAGE_KEY]: 'ky' });

            // The second has no language yet, then one of their own.
            await auth('SIGNED_IN', 'user-b');
            expect(profileLocales()).toEqual(['ky']);
            await auth('SIGNED_OUT');
            profileHas('en');
            await auth('SIGNED_IN', 'user-b');
            expect(textOf('locale')).toBe('en');
            expect(profileLocales()).toEqual(['ky']);
        });

        test('a choice left by a session that ended without a sign-out is not sent to the next person', async () => {
            const store = deviceStore({ [LOCALE_STORAGE_KEY]: choice('ky', 'user-a', true) });
            const auth = captureAuth();
            profileHas('en');
            renderProvider();
            await settle();
            expect(textOf('locale')).toBe('ky');

            await auth('SIGNED_IN', 'user-b');

            expect(textOf('locale')).toBe('en');
            expect(profileLocales()).toEqual([]);
            expect(store.has(LOCALE_STORAGE_KEY)).toBe(false);
        });

        test('a choice made offline stays its owner\'s when the session ends without a sign-out', async () => {
            const store = deviceStore();
            let auth = captureAuth();
            const first = renderProvider();
            await settle();
            await auth('INITIAL_SESSION', 'user-a');
            mockedApiRequest.mockRejectedValue(new Error('offline'));
            await press('ky');
            expect(store.get(LOCALE_STORAGE_KEY)).toBe(choice('ky', 'user-a', false));
            first.unmount();

            mockedApiRequest.mockReset().mockResolvedValue({ ok: true });
            auth = captureAuth();
            renderProvider();
            await settle();
            await auth('SIGNED_IN', 'user-b');
            expect(textOf('locale')).toBe('ky');
            expect(mockedApiRequest).not.toHaveBeenCalled();
            expect(Object.fromEntries(store)).toEqual({ [ACCOUNT_LOCALE_STORAGE_KEY]: 'ky' });
        });

        test('a choice that did not arrive is sent again when the app returns to the foreground', async () => {
            const toForeground = captureForeground();
            deviceStore();
            const auth = captureAuth();
            renderProvider();
            await settle();
            await auth('SIGNED_IN');
            mockedApiRequest.mockRejectedValueOnce(new Error('offline'));
            await press('ky');
            await toForeground();
            await toForeground();
            expect(profileLocales()).toEqual(['ky', 'ky']);
        });

        describe('a profile without a language', () => {
            const bodies = () => mockedApiRequest.mock.calls.map(([, init]) => JSON.parse(init.body));
            const serverKeeps = (locale: string) => mockedApiRequest.mockResolvedValue({ ok: true, data: { locale } });

            test('gets the phone language, kept as the account\'s and not as a choice', async () => {
                const store = deviceStore();
                phoneSpeaks('ky');
                serverKeeps('ky');
                const auth = captureAuth();
                renderProvider();
                await settle();
                await auth('SIGNED_IN', 'user-a');
                await auth('SIGNED_IN', 'user-a');
                expect(bodies()).toEqual([{ locale: 'ky', ifEmpty: true }]);
                expect(Object.fromEntries(store)).toEqual({ [ACCOUNT_LOCALE_STORAGE_KEY]: 'ky' });

                // It is the first person's now: the second, also without a language, does not get it.
                await auth('SIGNED_OUT');
                await auth('SIGNED_IN', 'user-b');
                expect(bodies()).toHaveLength(1);
            });

            test('that got another one meanwhile is shown in that one', async () => {
                deviceStore();
                phoneSpeaks('ky');
                serverKeeps('en');
                const auth = captureAuth();
                renderProvider();
                await settle();
                await auth('SIGNED_IN');
                expect(textOf('locale')).toBe('en');
            });

            test.each([
                ['the phone speaks none of the app\'s languages', {}, 'de'],
                ['the screen has the language of another account', { [ACCOUNT_LOCALE_STORAGE_KEY]: 'ky' }, 'ky'],
            ])('gets nothing when %s', async (_name, stored, phone) => {
                deviceStore(stored as Record<string, string>);
                phoneSpeaks(phone);
                const auth = captureAuth();
                renderProvider();
                await settle();
                await auth('SIGNED_IN');
                expect(bodies()).toEqual([]);
            });

            test('is not assumed when the read fails; a failed save is tried again on return to the app', async () => {
                const toForeground = captureForeground();
                const store = deviceStore();
                phoneSpeaks('ky');
                profileHas(null, { message: 'offline' });
                const auth = captureAuth();
                renderProvider();
                await settle();
                await auth('SIGNED_IN');
                expect(bodies()).toEqual([]);

                profileHas(null);
                mockedApiRequest.mockRejectedValueOnce(new Error('offline'));
                await toForeground();
                expect(bodies()).toHaveLength(1);
                expect(store.size).toBe(0);
                serverKeeps('ky');
                await toForeground();
                await toForeground();
                expect(bodies()).toHaveLength(2);
            });

            test('gets the language picked while it was read, not the phone\'s', async () => {
                deviceStore();
                phoneSpeaks('ky');
                let answer: (value: unknown) => void = () => {};
                profileHas(null).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
                const auth = captureAuth();
                renderProvider();
                await settle();
                await auth('SIGNED_IN');
                await press('en');
                answer({ data: { preferred_locale: null }, error: null });
                await settle();
                expect(bodies()).toEqual([{ locale: 'en' }]);
                expect(textOf('locale')).toBe('en');
            });
        });

        test('a choice the profile has is not sent at the next start; one that did not arrive is', async () => {
            deviceStore();
            let auth = captureAuth();
            const first = renderProvider();
            await settle();
            await auth('SIGNED_IN');
            await press('ky');
            mockedApiRequest.mockRejectedValue(new Error('offline'));
            first.unmount();

            auth = captureAuth();
            const second = renderProvider();
            await settle();
            await auth('SIGNED_IN');
            expect(profileLocales()).toEqual(['ky']);
            expect(textOf('locale')).toBe('ky');

            await press('en');
            expect(profileLocales()).toEqual(['ky', 'en']);
            second.unmount();

            mockedApiRequest.mockResolvedValue({ ok: true });
            auth = captureAuth();
            renderProvider();
            await settle();
            await auth('SIGNED_IN');
            await auth('SIGNED_IN');
            expect(profileLocales()).toEqual(['ky', 'en', 'en']);
        });

        test('a stored Russian is an explicit choice and is sent', async () => {
            const auth = captureAuth();
            (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('ru');
            renderProvider();
            await settle();

            await auth('SIGNED_IN');

            expect(profileLocales()).toEqual(['ru']);
        });

        test('KG, sign out, EN on the sign-in screen, sign in again: the profile gets en', async () => {
            const auth = captureAuth();
            (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('ky');
            renderProvider();
            await settle();

            await auth('SIGNED_IN');
            await auth('SIGNED_OUT');
            await press('en');
            expect(profileLocales()).toEqual(['ky']);

            await auth('SIGNED_IN');
            await auth('SIGNED_IN');

            expect(profileLocales()).toEqual(['ky', 'en']);
        });

        test('a change while signed in, then back while signed out: the next sign-in sends it again', async () => {
            const auth = captureAuth();
            (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('ky');
            renderProvider();
            await settle();

            await auth('SIGNED_IN');
            await press('en');
            await auth('SIGNED_OUT');
            await press('ky');
            await auth('SIGNED_IN');

            expect(profileLocales()).toEqual(['ky', 'en', 'ky']);
        });

        test('tapping the Russian already shown is a choice: it is stored and sent at the next sign-in', async () => {
            const auth = captureAuth();
            renderProvider();
            await settle();

            await press('ru');
            expect(SecureStore.setItemAsync).toHaveBeenCalledWith(LOCALE_STORAGE_KEY, choice('ru', null, false));
            await auth('SIGNED_IN');

            expect(profileLocales()).toEqual(['ru']);
        });
    });
});
