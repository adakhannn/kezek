'use client';

import {
    isFavoritesUnavailable,
    type FavoriteIdsResponse,
    type FavoriteToggleResponse,
} from '@shared-client/favorites';
import { useEffect, useSyncExternalStore } from 'react';

import { suppliesFetch as apiFetch } from '@/lib/supplies/suppliesView';

/**
 * The site's favorites state (favorites CONTRACT §5A): one store per page for every heart, the cabinet
 * list and the nav, so a heart tapped on the map card and the same branch in the list agree.
 *
 * - `GET /api/me/favorites/ids` is the probe: 200 → `ready`, 401 → `anon` (the feature is on, the
 *   visitor is signed out), 503 / 404 without the route (`isFavoritesUnavailable`) → `off` (every entry
 *   is hidden), anything else → `error` (hidden too; the next mount asks again).
 * - A visitor without a session cookie is `anon` without the request, when the page says the feature is on
 *   (`<html data-favorites="on">`, the root layout): most page views are guests', and each one paid for a 401.
 * - Writes are optimistic: the heart flips at once, `PUT` / `DELETE` follows, a refusal rolls it back with a
 *   toast (the server's text, e.g. the `favorite_limit` one; «Нет сети» offline). No offline queue.
 * - `apiFetch` is the generic `{ ok, data }` / `{ ok: false, error, message }` reader shared with supplies.
 */

export type FavoritesStatus = 'idle' | 'loading' | 'ready' | 'anon' | 'off' | 'error';
export type FavoritesToast = { id: string; message: string; type: 'success' | 'error' };
export type FavoritesState = { status: FavoritesStatus; ids: ReadonlySet<string>; toasts: FavoritesToast[] };
export type FavoritesT = (key: string, fallback?: string) => string;

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The query parameter that carries a favorite across sign-in (`?fav=<branchId>`). */
export const PENDING_FAVORITE_PARAM = 'fav';

/**
 * The sign-in this tab started from a heart (`{ branchId, at }` in sessionStorage). `?fav=` is acted on only
 * when it matches this record, so a crafted `?fav=<uuid>` link adds nothing (code review S3).
 */
export const FAVORITE_INTENT_STORAGE_KEY = 'kezek.favorites.signInIntent';
/** How long the heart's sign-in intent stays valid (the app's SecureStore slot uses the same 30 min). */
export const FAVORITE_INTENT_TTL_MS = 30 * 60 * 1000;

const INITIAL: FavoritesState = { status: 'idle', ids: new Set(), toasts: [] };

let state: FavoritesState = INITIAL;
let loading: Promise<FavoritesStatus> | null = null;
let toastSeq = 0;
const inFlight = new Set<string>();
const listeners = new Set<() => void>();

function update(patch: Partial<FavoritesState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

const getSnapshot = () => state;
const getServerSnapshot = () => INITIAL;

export function getFavoritesState(): FavoritesState {
    return state;
}

/** Tests only: a fresh store. */
export function resetFavoritesStore() {
    state = INITIAL;
    loading = null;
    inFlight.clear();
    toastSeq = 0;
}

/** A guest on a site with favorites on: known from the page itself. The session cookie is readable (createBrowserClient). */
function isKnownGuest(): boolean {
    if (typeof document === 'undefined' || document.documentElement.dataset.favorites !== 'on') return false;
    return !document.cookie.split(';').some((cookie) => /^\s*sb-.+-auth-token(?:\.\d+)?=/.test(cookie));
}

/** Reads the hearts' state once per page; later callers share the answer. */
export function ensureFavoritesLoaded(): Promise<FavoritesStatus> {
    if (loading) return loading;
    if (isKnownGuest()) {
        update({ status: 'anon' });
        loading = Promise.resolve('anon');
        return loading;
    }
    update({ status: 'loading' });
    loading = (async () => {
        const result = await apiFetch<FavoriteIdsResponse>('/api/me/favorites/ids');
        let status: FavoritesStatus;
        if (result.ok) {
            const ids = Array.isArray(result.data?.branchIds) ? result.data.branchIds.filter((id) => typeof id === 'string') : [];
            update({ status: 'ready', ids: new Set(ids) });
            status = 'ready';
        } else if (result.status === 401) {
            status = 'anon';
            update({ status });
        } else if (isFavoritesUnavailable(result.status, result.error)) {
            status = 'off';
            update({ status });
        } else {
            status = 'error';
            update({ status });
            loading = null;
        }
        return status;
    })();
    return loading;
}

export function pushFavoritesToast(message: string, type: FavoritesToast['type']) {
    toastSeq += 1;
    update({ toasts: [...state.toasts, { id: `fav-${toastSeq}`, message, type }] });
}

export function dismissFavoritesToast(id: string) {
    update({ toasts: state.toasts.filter((toast) => toast.id !== id) });
}

/** Branches the server has just listed as favorites (the cabinet list) join the hearts' state. */
export function mergeFavoriteIds(branchIds: string[]) {
    if (state.status !== 'ready' || branchIds.every((id) => state.ids.has(id) || inFlight.has(id))) return;
    const next = new Set(state.ids);
    branchIds.forEach((id) => {
        if (!inFlight.has(id)) next.add(id);
    });
    update({ ids: next });
}

function withId(ids: ReadonlySet<string>, branchId: string, on: boolean): Set<string> {
    const next = new Set(ids);
    if (on) next.add(branchId);
    else next.delete(branchId);
    return next;
}

/**
 * Adds (`on`) or removes a branch. Resolves true when the server has it so; false after a rollback (or
 * when the store is not ready, or a write for the branch is already on its way).
 */
export async function setFavorite(
    branchId: string,
    on: boolean,
    t: FavoritesT,
    options: { toastSuccess?: boolean } = {},
): Promise<boolean> {
    if (state.status !== 'ready' || inFlight.has(branchId)) return false;
    const before = state.ids.has(branchId);
    if (before !== on) update({ ids: withId(state.ids, branchId, on) });
    inFlight.add(branchId);
    const result = await apiFetch<FavoriteToggleResponse>(
        `/api/me/favorites/${encodeURIComponent(branchId)}`,
        { method: on ? 'PUT' : 'DELETE' },
    );
    inFlight.delete(branchId);
    if (result.ok) {
        if (options.toastSuccess) pushFavoritesToast(t(on ? 'favorites.added' : 'favorites.removed'), 'success');
        return true;
    }
    update({ ids: withId(state.ids, branchId, before) });
    if (result.status === 0) {
        pushFavoritesToast(t('favorites.offline'), 'error');
    } else if (result.status === 401) {
        update({ status: 'anon', ids: new Set() });
        pushFavoritesToast(t('favorites.signIn'), 'error');
    } else if (isFavoritesUnavailable(result.status, result.error)) {
        update({ status: 'off' });
    } else {
        pushFavoritesToast(result.message || t('favorites.error'), 'error');
    }
    return false;
}

/** The current page with `?fav=<branchId>` (an earlier `fav` replaced). */
export function pathWithPendingFavorite(branchId: string, location: Pick<Location, 'pathname' | 'search' | 'hash'>): string {
    const params = new URLSearchParams(location.search);
    params.set(PENDING_FAVORITE_PARAM, branchId);
    return `${location.pathname}?${params.toString()}${location.hash}`;
}

/** Sign-in that comes back to this page with the branch to add (CONTRACT §5A, site). */
export function favoriteSignInHref(branchId: string, location: Pick<Location, 'pathname' | 'search' | 'hash'>): string {
    return `/auth/sign-in?redirect=${encodeURIComponent(pathWithPendingFavorite(branchId, location))}`;
}

/** The page's `fav` after sign-in, when it is a UUID. */
export function readPendingFavorite(search: string): string | null {
    const value = new URLSearchParams(search).get(PENDING_FAVORITE_PARAM);
    return value && UUID_PATTERN.test(value) ? value.toLowerCase() : null;
}

/** The page's path and query without `fav`. */
export function pathWithoutPendingFavorite(location: Pick<Location, 'pathname' | 'search' | 'hash'>): string {
    const params = new URLSearchParams(location.search);
    params.delete(PENDING_FAVORITE_PARAM);
    const query = params.toString();
    return `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
}

/** The browser navigation, replaceable in tests (jsdom cannot navigate). */
export const favoritesNavigation = { assign: (href: string) => window.location.assign(href) };

function intentStorage(): Storage | null {
    try {
        return typeof window === 'undefined' ? null : window.sessionStorage;
    } catch {
        return null; // storage disabled: the intent is simply not kept
    }
}

/** Remembers that this tab is going to sign in to add `branchId`. */
export function rememberFavoriteSignInIntent(branchId: string, now: number = Date.now()) {
    try {
        intentStorage()?.setItem(FAVORITE_INTENT_STORAGE_KEY, JSON.stringify({ branchId: branchId.toLowerCase(), at: now }));
    } catch {
        // quota / privacy mode: no add after sign-in, the visitor taps the heart again
    }
}

/**
 * True when `branchId` is the branch this tab started sign-in for, at most 30 minutes ago. The record is
 * removed in every case, so one sign-in adds at most one favorite.
 */
export function consumeFavoriteSignInIntent(branchId: string, now: number = Date.now()): boolean {
    const storage = intentStorage();
    if (!storage) return false;
    let raw: string | null;
    try {
        raw = storage.getItem(FAVORITE_INTENT_STORAGE_KEY);
        storage.removeItem(FAVORITE_INTENT_STORAGE_KEY);
    } catch {
        return false;
    }
    if (!raw) return false;
    try {
        const intent = JSON.parse(raw) as { branchId?: unknown; at?: unknown };
        if (typeof intent.branchId !== 'string' || typeof intent.at !== 'number') return false;
        const age = now - intent.at;
        return intent.branchId === branchId.toLowerCase() && age >= 0 && age <= FAVORITE_INTENT_TTL_MS;
    } catch {
        return false;
    }
}

/** Sends the visitor to sign in; the page adds the branch when they come back. */
export function goToFavoriteSignIn(branchId: string) {
    rememberFavoriteSignInIntent(branchId);
    favoritesNavigation.assign(favoriteSignInHref(branchId, window.location));
}

/** The store, read on every change, without starting the probe (toasts, the pending intent). */
export function useFavoritesState(): FavoritesState {
    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** The store, read on every change; the first use on a page starts the probe. */
export function useFavorites(): FavoritesState {
    const snapshot = useFavoritesState();
    useEffect(() => {
        void ensureFavoritesLoaded();
    }, []);
    return snapshot;
}
