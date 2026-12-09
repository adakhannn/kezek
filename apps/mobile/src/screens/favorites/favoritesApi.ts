import {
    isFavoritesUnavailable,
    type BusinessFavoriteStats,
    type FavoriteIdsResponse,
    type FavoriteItem,
    type FavoritesListResponse,
    type FavoriteToggleResponse,
} from '@shared-client/favorites';

import { apiRequest } from '../../lib/api';
import { isNetworkError } from '../../lib/errors';
import { suppliesFailure, type SuppliesFailure } from '../../lib/supplies';
import { ensureCurrentBusiness } from '../manage/currentBusiness';

/**
 * «Избранное» (favorites CONTRACT §3A, docs/api/CLIENT_AND_AUTH_FLOWS.md «Избранное»): the client's
 * /api/me/favorites routes (Bearer) and the manager's /api/dashboard/favorites count. Every answer is the
 * `{ ok, data }` envelope. FAVORITES_ENABLED off → 503 `service_unavailable` before auth, so even a
 * signed-out probe learns that the feature is off; a signed-out 401 means it is on.
 */

type Envelope<T> = { ok?: boolean; data?: T };

export const favoritesKeys = {
    all: ['favorites'] as const,
    ids: (userId: string | null) => ['favorites', 'ids', userId] as const,
    list: (userId: string | null) => ['favorites', 'list', userId] as const,
    stats: (bizId: string) => ['manage', bizId, 'favorites'] as const,
};

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function unwrap<T>(response: Envelope<T> | null | undefined, valid: (data: unknown) => data is T): T {
    if (!response?.ok || !valid(response.data)) throw new Error('Unexpected favorites response');
    return response.data;
}

const isIds = (data: unknown): data is FavoriteIdsResponse => isRecord(data) && Array.isArray(data.branchIds);

function isItem(value: unknown): value is FavoriteItem {
    if (!isRecord(value) || typeof value.branchId !== 'string' || typeof value.bizId !== 'string') return false;
    return isRecord(value.business) && typeof value.business.slug === 'string' && typeof value.business.name === 'string'
        && isRecord(value.branch) && typeof value.branch.name === 'string' && typeof value.bookable === 'boolean';
}

const isList = (data: unknown): data is FavoritesListResponse => isRecord(data) && Array.isArray(data.items);
const isToggle = (data: unknown): data is FavoriteToggleResponse => isRecord(data) && typeof data.favorite === 'boolean';
const isStats = (data: unknown): data is BusinessFavoriteStats => isRecord(data) && typeof data.total === 'number' && Array.isArray(data.branches);

/** The branch ids the hearts show as filled. */
export async function fetchFavoriteIds(): Promise<string[]> {
    const data = unwrap(await apiRequest<Envelope<FavoriteIdsResponse>>('/api/me/favorites/ids'), isIds);
    return data.branchIds.filter((id): id is string => typeof id === 'string');
}

/** The full list, in the server's order (last visit, then the newest added); malformed rows are skipped. */
export async function fetchFavorites(): Promise<FavoritesListResponse> {
    const data = unwrap(await apiRequest<Envelope<FavoritesListResponse>>('/api/me/favorites'), isList);
    return { items: data.items.filter(isItem), limit: typeof data.limit === 'number' ? data.limit : 100 };
}

/** PUT adds, DELETE removes; both idempotent. */
export async function setFavorite(branchId: string, favorite: boolean): Promise<FavoriteToggleResponse> {
    const response = await apiRequest<Envelope<FavoriteToggleResponse>>(
        `/api/me/favorites/${encodeURIComponent(branchId)}`,
        { method: favorite ? 'PUT' : 'DELETE' },
    );
    return unwrap(response, isToggle);
}

/** «В избранном у N клиентов» per branch of the manager's business (branches with 0 are omitted). */
export async function fetchBusinessFavoriteStats(bizId: string): Promise<BusinessFavoriteStats> {
    await ensureCurrentBusiness(bizId);
    return unwrap(await apiRequest<Envelope<BusinessFavoriteStats>>('/api/dashboard/favorites'), isStats);
}

/** The refusal of a failed request (the same `{ error, message, details }` body as supplies). */
export function favoritesFailure(error: unknown): SuppliesFailure {
    return suppliesFailure(error);
}

/** The server does not offer favorites: hide every heart and block. */
export function favoritesUnavailable(error: unknown): boolean {
    const failure = favoritesFailure(error);
    return isFavoritesUnavailable(failure.status, failure.code);
}

/** Retry a read only when it may succeed: never for a hidden feature, a sign-in or another refusal. */
export function retryFavoritesRead(failureCount: number, error: unknown): boolean {
    const { status } = favoritesFailure(error);
    if (favoritesUnavailable(error)) return false;
    if (status !== null && status >= 400 && status < 500) return false;
    return failureCount < 2;
}

/** The toast of a failed add/remove: no connection, the server's own text (e.g. the limit), or a generic one. */
export function favoriteErrorText(error: unknown, texts: { offline: string; fallback: string }): string {
    const failure = favoritesFailure(error);
    // No HTTP answer at all: a lost connection or a timeout.
    if (failure.status === null) {
        return error instanceof Error && error.message.startsWith('Unexpected') && !isNetworkError(error) ? texts.fallback : texts.offline;
    }
    return failure.message ?? texts.fallback;
}
