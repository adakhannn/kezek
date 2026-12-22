/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { BRANCH_A, BRANCH_B, fail, NETWORK, ok, routedFetch } from '@/__tests__/helpers/favoritesFixtures';
import { BusinessFavoriteButton, FavoriteHeart } from '@/app/_components/favorites/FavoriteHeart';
import { FavoritesRoot } from '@/app/_components/favorites/FavoritesRoot';
import { SalonRow } from '@/app/_components/home/SalonRow';
import type { HomeRow } from '@/app/_components/home/homeModel';
import {
    consumeFavoriteSignInIntent,
    FAVORITE_INTENT_STORAGE_KEY,
    FAVORITE_INTENT_TTL_MS,
    favoriteSignInHref,
    favoritesNavigation,
    rememberFavoriteSignInIntent,
    getFavoritesState,
    pathWithoutPendingFavorite,
    readPendingFavorite,
    resetFavoritesStore,
} from '@/app/_components/favorites/favoritesStore';

jest.mock('@/app/_components/i18n/LanguageProvider', () => {
    const { ru } = jest.requireActual('@/app/_components/i18n/dictionaries/ru');
    const value = { locale: 'ru', t: (key: string, fallback?: string) => ru[key] ?? fallback ?? key };
    return { useLanguage: () => value };
});

const IDS = '/api/me/favorites/ids';
const assign = jest.fn();

beforeEach(() => {
    resetFavoritesStore();
    window.sessionStorage.clear();
    assign.mockClear();
    favoritesNavigation.assign = assign;
    window.history.replaceState(null, '', '/b/barber-x');
});

describe('the probe decides whether hearts exist', () => {
    test.each([
        ['flag off', fail(503, 'service_unavailable')],
        ['older server without the route', fail(404, 'not_found_route')],
        ['a failed read', fail(500, 'internal')],
    ])('%s → no heart', async (_name, reply) => {
        routedFetch({ [`GET ${IDS}`]: reply });
        render(<FavoriteHeart branchId={BRANCH_A} />);
        await waitFor(() => expect(['off', 'error']).toContain(getFavoritesState().status));
        expect(screen.queryByTestId('favorite-heart')).toBeNull();
    });

    describe('the page says favorites are on', () => {
        beforeEach(() => { document.documentElement.dataset.favorites = 'on'; });
        afterEach(() => {
            delete document.documentElement.dataset.favorites;
            document.cookie = 'sb-ref-auth-token.0=; max-age=0';
            document.cookie = 'sb-ref-auth-token-code-verifier=; max-age=0';
        });

        test('a guest gets the heart without a request; a half-finished sign-in is still a guest', async () => {
            document.cookie = 'sb-ref-auth-token-code-verifier=x';
            const { calls } = routedFetch({});
            render(<FavoriteHeart branchId={BRANCH_A} />);
            fireEvent.click(await screen.findByTestId('favorite-heart'));
            expect(assign).toHaveBeenCalledTimes(1);
            expect(calls).toHaveLength(0);
        });

        test('a signed-in visitor is still read from the server', async () => {
            document.cookie = 'sb-ref-auth-token.0=x';
            const { calls } = routedFetch({ [`GET ${IDS}`]: ok({ branchIds: [BRANCH_A] }) });
            render(<FavoriteHeart branchId={BRANCH_A} />);
            expect((await screen.findByTestId('favorite-heart')).getAttribute('aria-pressed')).toBe('true');
            expect(calls).toHaveLength(1);
        });
    });

    test('one probe for every heart on the page', async () => {
        const { calls } = routedFetch({ [`GET ${IDS}`]: ok({ branchIds: [BRANCH_A] }) });
        render(<><FavoriteHeart branchId={BRANCH_A} testId="h1" /><FavoriteHeart branchId={BRANCH_B} testId="h2" /></>);
        expect(await screen.findByTestId('h1')).toBeTruthy();
        expect(screen.getByTestId('h1').getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByTestId('h2').getAttribute('aria-pressed')).toBe('false');
        expect(screen.getByTestId('h1').getAttribute('aria-label')).toBe('Убрать из избранного');
        expect(screen.getByTestId('h2').getAttribute('aria-label')).toBe('Добавить в избранное');
        expect(calls.filter((call) => call.url === IDS)).toHaveLength(1);
    });
});

describe('signed out', () => {
    test('401 = feature on: the heart leads to sign-in that comes back with ?fav', async () => {
        routedFetch({ [`GET ${IDS}`]: fail(401, 'unauthorized') });
        window.history.replaceState(null, '', '/b/barber-x?branch=x#top');
        render(<FavoriteHeart branchId={BRANCH_A} />);
        fireEvent.click(await screen.findByTestId('favorite-heart'));
        expect(assign).toHaveBeenCalledWith(`/auth/sign-in?redirect=${encodeURIComponent(`/b/barber-x?branch=x&fav=${BRANCH_A}#top`)}`);
        expect(screen.getByTestId('favorite-heart').getAttribute('aria-label')).toBe('Войдите, чтобы сохранять в избранное');
        const intent = JSON.parse(window.sessionStorage.getItem(FAVORITE_INTENT_STORAGE_KEY) ?? 'null');
        expect(intent).toEqual({ branchId: BRANCH_A, at: expect.any(Number) });
    });

    test('several branches: the intent is kept only after a branch was picked', async () => {
        routedFetch({ [`GET ${IDS}`]: fail(401, 'unauthorized') });
        render(<BusinessFavoriteButton branches={[{ id: BRANCH_A, name: 'Центр' }, { id: BRANCH_B, name: 'Юг' }]} />);
        fireEvent.click(await screen.findByTestId('business-favorite'));
        expect(assign).not.toHaveBeenCalled();
        expect(screen.getByText('Какой филиал добавить?')).toBeTruthy();
        fireEvent.click(screen.getByTestId(`favorite-branch-${BRANCH_B}`));
        expect(assign).toHaveBeenCalledWith(favoriteSignInHref(BRANCH_B, window.location));
    });
});

describe('signed in', () => {
    test('optimistic add, then the server confirms', async () => {
        let release: () => void = () => {};
        const delay = new Promise<void>((resolve) => { release = resolve; });
        const { calls } = routedFetch({
            [`GET ${IDS}`]: ok({ branchIds: [] }),
            [`PUT /api/me/favorites/${BRANCH_A}`]: { ...ok({ favorite: true, added: true, count: 1 }), delay },
        });
        render(<FavoriteHeart branchId={BRANCH_A} />);
        const heart = await screen.findByTestId('favorite-heart');
        fireEvent.click(heart);
        // Flipped before the server answers.
        expect(heart.getAttribute('aria-pressed')).toBe('true');
        await act(async () => { release(); await delay; });
        expect(heart.getAttribute('aria-pressed')).toBe('true');
        expect(calls.find((call) => call.method === 'PUT')?.body).toBeUndefined();
    });

    test('limit: rolled back with the server text', async () => {
        routedFetch({
            [`GET ${IDS}`]: ok({ branchIds: [] }),
            [`PUT /api/me/favorites/${BRANCH_A}`]: fail(409, 'favorite_limit', 'В избранном уже 100 заведений — уберите одно, чтобы добавить новое.', { limit: 100 }),
        });
        render(<><FavoriteHeart branchId={BRANCH_A} /><FavoritesRoot /></>);
        fireEvent.click(await screen.findByTestId('favorite-heart'));
        expect(await screen.findByText('В избранном уже 100 заведений — уберите одно, чтобы добавить новое.')).toBeTruthy();
        expect(screen.getByTestId('favorite-heart').getAttribute('aria-pressed')).toBe('false');
    });

    test('offline remove: rolled back with «Нет сети»', async () => {
        routedFetch({ [`GET ${IDS}`]: ok({ branchIds: [BRANCH_A] }), [`DELETE /api/me/favorites/${BRANCH_A}`]: NETWORK });
        render(<><FavoriteHeart branchId={BRANCH_A} /><FavoritesRoot /></>);
        fireEvent.click(await screen.findByTestId('favorite-heart'));
        expect(await screen.findByText('Нет сети — не удалось сохранить')).toBeTruthy();
        expect(screen.getByTestId('favorite-heart').getAttribute('aria-pressed')).toBe('true');
    });

    test('a write that meets the flag turned off hides the hearts', async () => {
        routedFetch({ [`GET ${IDS}`]: ok({ branchIds: [] }), [`PUT /api/me/favorites/${BRANCH_A}`]: fail(503, 'service_unavailable') });
        render(<FavoriteHeart branchId={BRANCH_A} />);
        fireEvent.click(await screen.findByTestId('favorite-heart'));
        await waitFor(() => expect(screen.queryByTestId('favorite-heart')).toBeNull());
    });

    test('salon page: one branch toggles it, several open the picker; filled when any is saved', async () => {
        routedFetch({
            [`GET ${IDS}`]: ok({ branchIds: [BRANCH_B] }),
            [`PUT /api/me/favorites/${BRANCH_A}`]: ok({ favorite: true, added: true, count: 2 }),
            [`DELETE /api/me/favorites/${BRANCH_B}`]: ok({ favorite: false, removed: true, count: 1 }),
        });
        const { unmount } = render(<BusinessFavoriteButton branches={[{ id: BRANCH_A, name: 'Центр' }]} />);
        const single = await screen.findByTestId('business-favorite');
        expect(single.getAttribute('aria-pressed')).toBe('false');
        expect(screen.queryByTestId('favorite-branch-picker')).toBeNull();
        unmount();

        render(<BusinessFavoriteButton branches={[{ id: BRANCH_A, name: 'Центр' }, { id: BRANCH_B, name: 'Юг', address: 'ул. Масалиева, 5' }]} />);
        const button = await screen.findByTestId('business-favorite');
        expect(button.getAttribute('data-active')).toBe('true');
        fireEvent.click(button);
        const b = screen.getByTestId(`favorite-branch-${BRANCH_B}`) as HTMLInputElement;
        expect(b.checked).toBe(true);
        expect(screen.getByText('ул. Масалиева, 5')).toBeTruthy();
        fireEvent.click(b);
        await waitFor(() => expect(button.getAttribute('data-active')).toBe('false'));
        fireEvent.click(screen.getByTestId(`favorite-branch-${BRANCH_A}`));
        await waitFor(() => expect(button.getAttribute('data-active')).toBe('true'));
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByTestId('favorite-branch-picker')).toBeNull();
    });
});

describe('the favorite chosen before sign-in (?fav=)', () => {
    test('helpers: only a UUID counts, the rest of the query stays', () => {
        expect(readPendingFavorite(`?fav=${BRANCH_A.toUpperCase()}`)).toBe(BRANCH_A);
        expect(readPendingFavorite('?fav=abc')).toBeNull();
        expect(pathWithoutPendingFavorite({ pathname: '/map', search: `?q=1&fav=${BRANCH_A}`, hash: '' })).toBe('/map?q=1');
        expect(pathWithoutPendingFavorite({ pathname: '/map', search: `?fav=${BRANCH_A}`, hash: '#x' })).toBe('/map#x');
    });

    test('the sign-in intent: same branch within 30 minutes, used once', () => {
        const t0 = 1_000_000;
        rememberFavoriteSignInIntent(BRANCH_A.toUpperCase(), t0);
        expect(consumeFavoriteSignInIntent(BRANCH_A, t0 + FAVORITE_INTENT_TTL_MS)).toBe(true);
        expect(consumeFavoriteSignInIntent(BRANCH_A, t0 + 1)).toBe(false); // already used
        rememberFavoriteSignInIntent(BRANCH_A, t0);
        expect(consumeFavoriteSignInIntent(BRANCH_A, t0 + FAVORITE_INTENT_TTL_MS + 1)).toBe(false); // too old
        expect(window.sessionStorage.getItem(FAVORITE_INTENT_STORAGE_KEY)).toBeNull();
        rememberFavoriteSignInIntent(BRANCH_A, t0);
        expect(consumeFavoriteSignInIntent(BRANCH_B, t0 + 1)).toBe(false); // another branch
        expect(window.sessionStorage.getItem(FAVORITE_INTENT_STORAGE_KEY)).toBeNull();
        window.sessionStorage.setItem(FAVORITE_INTENT_STORAGE_KEY, 'not json');
        expect(consumeFavoriteSignInIntent(BRANCH_A, t0)).toBe(false);
        expect(consumeFavoriteSignInIntent(BRANCH_A, t0)).toBe(false); // nothing stored
    });

    test('a crafted ?fav= link (no sign-in started here) sends nothing and drops fav', async () => {
        window.history.replaceState(null, '', `/b/barber-x?branch=x&fav=${BRANCH_A}`);
        const { calls } = routedFetch({
            [`GET ${IDS}`]: ok({ branchIds: [] }),
            [`PUT /api/me/favorites/${BRANCH_A}`]: ok({ favorite: true, added: true, count: 1 }),
        });
        render(<FavoritesRoot />);
        await waitFor(() => expect(window.location.pathname + window.location.search).toBe('/b/barber-x?branch=x'));
        expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
        expect(screen.queryByText('Добавлено в избранное')).toBeNull();
        expect(getFavoritesState().ids.has(BRANCH_A)).toBe(false);
    });

    test('an intent for another branch does not let a crafted fav through, and is spent', async () => {
        rememberFavoriteSignInIntent(BRANCH_B);
        window.history.replaceState(null, '', `/map?fav=${BRANCH_A}`);
        const { calls } = routedFetch({ [`GET ${IDS}`]: ok({ branchIds: [] }) });
        render(<FavoritesRoot />);
        await waitFor(() => expect(window.location.search).toBe(''));
        expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
        expect(window.sessionStorage.getItem(FAVORITE_INTENT_STORAGE_KEY)).toBeNull();
    });

    test('with a session: PUT, «Добавлено в избранное», fav removed from the address', async () => {
        rememberFavoriteSignInIntent(BRANCH_A);
        window.history.replaceState(null, '', `/b/barber-x?branch=x&fav=${BRANCH_A}`);
        const { calls } = routedFetch({
            [`GET ${IDS}`]: ok({ branchIds: [] }),
            [`PUT /api/me/favorites/${BRANCH_A}`]: ok({ favorite: true, added: true, count: 1 }),
        });
        render(<FavoritesRoot />);
        expect(await screen.findByText('Добавлено в избранное')).toBeTruthy();
        expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
        await waitFor(() => expect(window.location.pathname + window.location.search).toBe('/b/barber-x?branch=x'));
        expect(getFavoritesState().ids.has(BRANCH_A)).toBe(true);
    });

    test('without a session nothing is sent, fav is dropped', async () => {
        rememberFavoriteSignInIntent(BRANCH_A);
        window.history.replaceState(null, '', `/map?fav=${BRANCH_A}`);
        const { calls } = routedFetch({ [`GET ${IDS}`]: fail(401, 'unauthorized') });
        render(<FavoritesRoot />);
        await waitFor(() => expect(window.location.search).toBe(''));
        expect(window.location.pathname).toBe('/map');
        expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
    });
});

describe('placement', () => {
    const salon = (branches: HomeRow['salon']['branches']): HomeRow['salon'] => ({
        id: 'biz-1', slug: 'barber-x', name: 'Barber X', address: null, review_avg: null, review_count: 0, branches,
    });

    test('home rows: the heart only for a salon with exactly one active branch, outside the row link', async () => {
        routedFetch({ [`GET ${IDS}`]: ok({ branchIds: [] }) });
        const one: HomeRow = { salon: salon([{ id: BRANCH_A, name: 'Центр', address: null }]), time: { kind: 'unknown' }, hasPromotion: false, branch: null };
        const two: HomeRow = { ...one, salon: salon([{ id: BRANCH_A, name: 'Центр', address: null }, { id: BRANCH_B, name: 'Юг', address: null }]) };
        const { unmount } = render(<SalonRow row={one} href="/b/barber-x" />);
        const heart = await screen.findByTestId('salon-row-favorite');
        expect(heart.closest('a')).toBeNull();
        unmount();
        render(<SalonRow row={two} href="/b/barber-x" />);
        await waitFor(() => expect(getFavoritesState().status).toBe('ready'));
        expect(screen.queryByTestId('salon-row-favorite')).toBeNull();
    });
});
