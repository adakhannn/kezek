/** @jest-environment jsdom */
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { AuthStatusUpdater } from '@/app/_components/AuthStatusWrapper';
import { LanguageProvider, useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { resetPreferredLocaleSyncForTests } from '@/lib/preferredLocaleSync';

// FE-10: the site language becomes the signed-in user's notification language.
let authCallback: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;
const mockRefresh = jest.fn();
const mockProfileRead = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
jest.mock('@/lib/supabaseClient', () => ({
    supabase: { auth: { onAuthStateChange: (callback: typeof authCallback) => {
        authCallback = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
    } }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => mockProfileRead() }) }) }) },
}));

function Switcher() {
    const { locale, setLocale } = useLanguage();
    return <><p data-testid="locale">{locale}</p>{(['ru', 'en', 'ky'] as const).map(next => <button key={next} onClick={() => setLocale(next)}>{next}</button>)}</>;
}

const fetchMock = jest.fn();
const originalFetch = global.fetch;
const flush = (ms = 10) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const profileHas = (preferred_locale: string | null) => mockProfileRead.mockResolvedValue({ data: { preferred_locale }, error: null });
const toProfile = () => fetchMock.mock.calls.filter(([url]) => url === '/api/profile/locale') as [string, RequestInit][];
const sentLocales = () => toProfile().map(([, init]) => {
    expect(init.method).toBe('POST');
    return JSON.parse(String(init.body)).locale;
});
const signIn = (event: AuthChangeEvent, userId: string | null) =>
    act(() => { authCallback?.(event, userId ? { user: { id: userId } } as Session : null); });

beforeEach(() => {
    resetPreferredLocaleSyncForTests();
    mockRefresh.mockReset();
    mockProfileRead.mockReset();
    profileHas(null);
    window.localStorage.clear();
    document.cookie = 'kezek_lang=ky; path=/';
    fetchMock.mockReset().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => { global.fetch = originalFetch; });

/** The listener starts once the Supabase client has loaded. */
async function renderApp() {
    authCallback = undefined;
    render(<LanguageProvider initialLocale="ky"><AuthStatusUpdater /><Switcher /></LanguageProvider>);
    for (let i = 0; i < 5 && !authCallback; i += 1) await act(async () => {});
}

it('a signed-in user\'s language is saved on load once, and again on each change', async () => {
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    await flush();
    expect(sentLocales()).toEqual(['ky']);

    fireEvent.click(screen.getByText('en'));
    await flush();
    expect(sentLocales()).toEqual(['ky', 'en']);
    expect(window.localStorage.getItem('kezek_locale_saved')).toBe('user-1:en');
});

it('a language already saved for this user is not sent again on the next load', async () => {
    window.localStorage.setItem('kezek_locale_saved', 'user-1:ky');
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    await flush();
    expect(sentLocales()).toEqual([]);
});

it('signed out: nothing is sent; after sign-in the current language is saved', async () => {
    await renderApp();
    signIn('INITIAL_SESSION', null);
    fireEvent.click(screen.getByText('ru'));
    await flush();
    expect(sentLocales()).toEqual([]);

    signIn('SIGNED_IN', 'user-2');
    await flush();
    expect(sentLocales()).toEqual(['ru']);
});

it('a browser where nobody chose a language shows the one the account has and does not overwrite it', async () => {
    profileHas('en');
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    await flush();

    expect(screen.getByTestId('locale').textContent).toBe('en');
    expect(document.cookie).toContain('kezek_lang=en');
    await flush(200);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(sentLocales()).toEqual([]);
    expect(window.localStorage.getItem('kezek_locale_saved')).toBe('user-1:en');
    expect(window.localStorage.getItem('kezek_locale_chosen')).toBeNull();
});

it('a sign-in that also brings the account\'s language refreshes the page once', async () => {
    mockProfileRead.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
        return { data: { preferred_locale: 'en' }, error: null };
    });
    await renderApp();
    signIn('INITIAL_SESSION', null);
    signIn('SIGNED_IN', 'user-1');
    await flush(700);

    expect(screen.getByTestId('locale').textContent).toBe('en');
    expect(mockRefresh).toHaveBeenCalledTimes(1);
});

/** The next page load of the same browser, optionally opened by a ?lang= link (middleware sets the cookie). */
async function reload(lang?: string) {
    cleanup();
    resetPreferredLocaleSyncForTests();
    if (lang) document.cookie = `kezek_lang=${lang}; path=/`;
    fetchMock.mockClear();
    await renderApp();
}

it.each([
    ['has a language', 'en', 'en'],
    ['has none', null, 'ru'],
])('shared browser: the choice of the first person is not sent to the second, who %s', async (_name, saved, shown) => {
    await renderApp();
    signIn('INITIAL_SESSION', 'user-a');
    fireEvent.click(screen.getByText('ru'));
    await flush();
    expect(sentLocales()).toEqual(['ru']);
    signIn('SIGNED_OUT', null);
    fetchMock.mockClear();

    profileHas(saved);
    signIn('SIGNED_IN', 'user-b');
    await flush();
    expect(screen.getByTestId('locale').textContent).toBe(shown);
    await reload();
    signIn('INITIAL_SESSION', 'user-b');
    await flush();
    expect(sentLocales()).toEqual([]);
});

it('a language picked signed out goes to the one who signs in next, and to nobody after', async () => {
    await renderApp();
    signIn('INITIAL_SESSION', null);
    fireEvent.click(screen.getByText('ru'));
    signIn('SIGNED_IN', 'user-a');
    await flush();
    signIn('SIGNED_OUT', null);
    signIn('SIGNED_IN', 'user-b');
    await flush();
    expect(sentLocales()).toEqual(['ru']);
});

it('a language adopted from one account is not saved to the next one without a language', async () => {
    profileHas('en');
    await renderApp();
    signIn('INITIAL_SESSION', 'user-a');
    await flush();
    signIn('SIGNED_OUT', null);
    profileHas(null);
    signIn('SIGNED_IN', 'user-b');
    await flush();
    expect(screen.getByTestId('locale').textContent).toBe('en');
    expect(sentLocales()).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'en' }));
    await flush();
    expect(sentLocales()).toEqual(['en']);
});

it('a ?lang= link does not rewrite the profile, even in the language of an older choice', async () => {
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    fireEvent.click(screen.getByText('en'));
    await flush();
    expect(sentLocales()).toEqual(['en']);

    // Later the person switched to Kyrgyz in the app.
    profileHas('ky');
    await reload('ru');
    signIn('INITIAL_SESSION', 'user-1');
    await flush();
    expect(sentLocales()).toEqual([]);
    expect(screen.getByTestId('locale').textContent).toBe('ky');

    await reload('en');
    signIn('INITIAL_SESSION', 'user-1');
    await flush();
    expect(sentLocales()).toEqual([]);
    expect(screen.getByTestId('locale').textContent).toBe('ky');
});

it('a page opened by a ?lang= link stays in that language and saves nothing, also for an account without one', async () => {
    window.history.replaceState(null, '', '/terms?lang=ky&from=app#top');
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    await flush();
    expect(mockProfileRead).not.toHaveBeenCalled();
    expect(sentLocales()).toEqual([]);
    expect(screen.getByTestId('locale').textContent).toBe('ky');

    // A pick on that page wins over the address, which would otherwise bring Kyrgyz back on the refresh.
    fireEvent.click(screen.getByText('ru'));
    await flush();
    expect(window.location.search + window.location.hash).toBe('?from=app#top');
    expect(sentLocales()).toEqual(['ru']);
    window.history.replaceState(null, '', '/');
});

it('a choice the profile already has is not sent again after another person used the browser', async () => {
    window.localStorage.setItem('kezek_locale_chosen', JSON.stringify({ locale: 'ky', owner: 'user-a', sent: true }));
    window.localStorage.setItem('kezek_locale_saved', 'user-b:ky');
    profileHas('en');
    await renderApp();
    signIn('INITIAL_SESSION', 'user-a');
    await flush();
    expect(sentLocales()).toEqual([]);
    expect(screen.getByTestId('locale').textContent).toBe('en');
});

it('the browser\'s own language is sent as a guess, a picked one is not', async () => {
    const bodies = () => toProfile().map(([, init]) => JSON.parse(String(init.body)));
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    await flush();
    fireEvent.click(screen.getByText('en'));
    await flush();
    expect(bodies()).toEqual([{ locale: 'ky', ifEmpty: true }, { locale: 'en' }]);
});

it('a guess the server did not take is not remembered as saved', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, data: { locale: 'en' } }) });
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    await flush();
    expect(window.localStorage.getItem('kezek_locale_saved')).toBeNull();
});

it('the old bare flag proves no choice: the account\'s language is shown', async () => {
    window.localStorage.setItem('kezek_locale_chosen', '1');
    profileHas('en');
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    await flush();
    expect(sentLocales()).toEqual([]);
    expect(screen.getByTestId('locale').textContent).toBe('en');
});

it('a language chosen here before the sign-in wins over the account\'s', async () => {
    profileHas('en');
    await renderApp();
    signIn('INITIAL_SESSION', null);
    fireEvent.click(screen.getByText('ru'));
    signIn('SIGNED_IN', 'user-1');
    await flush();

    expect(mockProfileRead).not.toHaveBeenCalled();
    expect(sentLocales()).toEqual(['ru']);
    expect(screen.getByTestId('locale').textContent).toBe('ru');
});

it('a choice made while the account is read stays', async () => {
    profileHas('en');
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    fireEvent.click(screen.getByText('ru'));
    await flush();

    expect(sentLocales()).toEqual(['ru']);
    expect(screen.getByTestId('locale').textContent).toBe('ru');
});

it('an account that cannot be read changes nothing and is asked again on the next load', async () => {
    mockProfileRead.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await renderApp();
    signIn('INITIAL_SESSION', 'user-1');
    await flush();

    expect(screen.getByTestId('locale').textContent).toBe('ky');
    expect(sentLocales()).toEqual([]);
    expect(window.localStorage.getItem('kezek_locale_saved')).toBeNull();
});

it('a 401 or a network error changes nothing in the page and is tried again later', async () => {
    fetchMock.mockImplementation(async (url: string) => {
        if (url !== '/api/profile/locale') return { ok: true, status: 200 };
        if (toProfile().length > 1) throw new Error('offline');
        return { ok: false, status: 401 };
    });
    await renderApp();
    fireEvent.click(screen.getByText('en'));
    await flush();
    signIn('INITIAL_SESSION', 'user-3');
    await flush();
    expect(sentLocales()).toEqual(['en', 'en']);
    expect(window.localStorage.getItem('kezek_locale_saved')).toBeNull();
    expect(document.cookie).toContain('kezek_lang=en');
});
