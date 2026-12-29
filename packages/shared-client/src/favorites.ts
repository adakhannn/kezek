/**
 * Favorites («Избранное»): a client's saved salon branches (favorites CONTRACT §3A, §4A). The HTTP
 * shapes shared by the website, the app and tests. Pure types, constants and guards; no runtime
 * dependencies. The server maps the snake_case RPC results to these camelCase shapes
 * (apps/web/src/lib/favorites/favoritesMappers.ts).
 *
 * Every route is behind FAVORITES_ENABLED: off → 503 `service_unavailable` before auth, and the UIs
 * hide the feature (`isFavoritesUnavailable`).
 */

/** At most this many favorite branches per client; the next add answers 409 `favorite_limit` `{ limit }`. */
export const FAVORITES_LIMIT = 100;

export const FAVORITE_ERROR_CODES = [
    'favorite_limit', 'favorite_busy', 'not_found', 'validation', 'unauthorized', 'service_unavailable',
] as const;
export type FavoriteErrorCode = (typeof FAVORITE_ERROR_CODES)[number];

export function isFavoriteErrorCode(value: unknown): value is FavoriteErrorCode {
    return typeof value === 'string' && (FAVORITE_ERROR_CODES as readonly string[]).includes(value);
}

export type FavoriteBusiness = {
    slug: string;
    name: string;
    logoUrl: string | null;
    coverUrl: string | null;
    /** null when the business has no published reviews yet. */
    reviewAvg: number | null;
    reviewCount: number;
};

export type FavoriteBranch = {
    name: string;
    address: string | null;
    isActive: boolean;
};

/** One row of GET /api/me/favorites. */
export type FavoriteItem = {
    branchId: string;
    bizId: string;
    business: FavoriteBusiness;
    branch: FavoriteBranch;
    /**
     * The branch is active and the business takes online bookings. false → a grey row
     * «Больше не принимает записи», no «Записаться», removing still works.
     */
    bookable: boolean;
    /** ISO instant of the client's latest completed (`paid`) visit in this branch; null when none. */
    lastVisitAt: string | null;
    /** ISO instant the branch was added. */
    addedAt: string;
};

/** GET /api/me/favorites — ordered by `lastVisitAt` desc (nulls last), then `addedAt` desc. */
export type FavoritesListResponse = { items: FavoriteItem[]; limit: number };

/** GET /api/me/favorites/ids — the hearts' state; cheap. */
export type FavoriteIdsResponse = { branchIds: string[] };

/**
 * PUT /api/me/favorites/[branchId] → `{ favorite: true, added, count }`;
 * DELETE /api/me/favorites/[branchId] → `{ favorite: false, removed, count }`. Both are idempotent:
 * `added` / `removed` is false when nothing changed. `count` = the client's favorites after the call.
 */
export type FavoriteToggleResponse = {
    favorite: boolean;
    added?: boolean;
    removed?: boolean;
    count: number;
};

export type FavoriteBranchCount = { branchId: string; count: number };

/**
 * GET /api/dashboard/favorites — no names or contacts. `total` = distinct clients with any branch of
 * the business in favorites; `branches` omits branches with 0.
 */
export type BusinessFavoriteStats = { total: number; branches: FavoriteBranchCount[] };

/**
 * The server does not offer favorites (supplies I7 rule): 503 other than `favorite_busy` (the flag is
 * off) or 404 other than `not_found` (an older server without the route) → hide every entry.
 * 503 `favorite_busy` is a retry and 404 `not_found` a real answer (the branch is gone).
 */
export function isFavoritesUnavailable(status: number | null | undefined, code: string | null | undefined): boolean {
    if (status === 503) return code !== 'favorite_busy';
    if (status === 404) return code !== 'not_found';
    return false;
}

export type FavoriteBookingTarget = { slug: string; branchId: string };

/**
 * Where «Записаться» of a favorite leads: the booking flow of that business with the branch preset
 * (site `/b/<slug>?branch=<id>#services`, app `Booking { slug, branch }`), or null when the row is not
 * bookable (no button).
 */
export function favoriteBookingTarget(item: Pick<FavoriteItem, 'branchId' | 'bookable' | 'business'>): FavoriteBookingTarget | null {
    if (!item.bookable || !item.business.slug || !item.branchId) return null;
    return { slug: item.business.slug, branchId: item.branchId };
}
