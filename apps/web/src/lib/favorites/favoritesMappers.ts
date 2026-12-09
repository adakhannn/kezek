import type {
    BusinessFavoriteStats,
    FavoriteIdsResponse,
    FavoriteItem,
    FavoriteToggleResponse,
} from '@shared-client/favorites';

/**
 * snake_case jsonb of the favorites RPCs (migration 20261226090000) -> the camelCase HTTP shapes of
 * @shared-client/favorites (favorites CONTRACT §3A, §4A). Every field is copied explicitly, so a column added in
 * SQL never leaks into the API by accident. A result that is not the expected shape throws: the caller answers 500.
 */

type Json = Record<string, unknown>;

export class FavoriteShapeError extends Error {
    constructor(what: string) {
        super(`Unexpected favorites result: ${what}`);
        this.name = 'FavoriteShapeError';
    }
}

function rec(value: unknown, what: string): Json {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new FavoriteShapeError(what);
    return value as Json;
}

function id(value: unknown, what: string): string {
    if (typeof value !== 'string' || !value) throw new FavoriteShapeError(what);
    return value;
}

function strOrNull(value: unknown): string | null {
    return typeof value === 'string' && value ? value : null;
}

function int(value: unknown, what: string): number {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(n) || n < 0) throw new FavoriteShapeError(what);
    return n;
}

function numOrNull(value: unknown): number | null {
    if (value == null || value === '') return null;
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : null;
}

function bool(value: unknown, what: string): boolean {
    if (typeof value !== 'boolean') throw new FavoriteShapeError(what);
    return value;
}

/** An ISO instant from PostgreSQL's jsonb timestamptz text, or null. */
function instant(value: unknown): string | null {
    if (typeof value !== 'string' || !value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function mapFavoriteItem(value: unknown): FavoriteItem {
    const row = rec(value, 'item');
    const business = rec(row.business, 'item.business');
    const branch = rec(row.branch, 'item.branch');
    const addedAt = instant(row.added_at);
    if (!addedAt) throw new FavoriteShapeError('item.added_at');
    return {
        branchId: id(row.branch_id, 'item.branch_id'),
        bizId: id(row.biz_id, 'item.biz_id'),
        business: {
            slug: typeof business.slug === 'string' ? business.slug : '',
            name: typeof business.name === 'string' ? business.name : '',
            logoUrl: strOrNull(business.logo_url),
            coverUrl: strOrNull(business.cover_url),
            reviewAvg: numOrNull(business.review_avg),
            reviewCount: business.review_count == null ? 0 : int(business.review_count, 'item.business.review_count'),
        },
        branch: {
            name: typeof branch.name === 'string' ? branch.name : '',
            address: strOrNull(branch.address),
            isActive: bool(branch.is_active, 'item.branch.is_active'),
        },
        bookable: bool(row.bookable, 'item.bookable'),
        lastVisitAt: instant(row.last_visit_at),
        addedAt,
    };
}

/** favorite_list -> FavoriteItem[] (the route adds `limit`). */
export function mapFavoriteList(value: unknown): FavoriteItem[] {
    const row = rec(value, 'list');
    if (!Array.isArray(row.items)) throw new FavoriteShapeError('list.items');
    return row.items.map(mapFavoriteItem);
}

/** favorite_branch_ids (uuid[]) -> { branchIds }. */
export function mapFavoriteIds(value: unknown): FavoriteIdsResponse {
    if (value === null) return { branchIds: [] };
    if (!Array.isArray(value)) throw new FavoriteShapeError('ids');
    return { branchIds: value.map((entry) => id(entry, 'ids[]')) };
}

/** favorite_add -> { favorite: true, added, count }. */
export function mapFavoriteAdd(value: unknown): FavoriteToggleResponse {
    const row = rec(value, 'add');
    return { favorite: true, added: bool(row.added, 'add.added'), count: int(row.count, 'add.count') };
}

/** favorite_remove -> { favorite: false, removed, count }. */
export function mapFavoriteRemove(value: unknown): FavoriteToggleResponse {
    const row = rec(value, 'remove');
    return { favorite: false, removed: bool(row.removed, 'remove.removed'), count: int(row.count, 'remove.count') };
}

/** business_favorite_stats -> { total, branches } (branches with 0 are never in the SQL result). */
export function mapBusinessFavoriteStats(value: unknown): BusinessFavoriteStats {
    const row = rec(value, 'stats');
    if (!Array.isArray(row.branches)) throw new FavoriteShapeError('stats.branches');
    return {
        total: int(row.total, 'stats.total'),
        branches: row.branches.map((entry) => {
            const branch = rec(entry, 'stats.branches[]');
            return { branchId: id(branch.branch_id, 'stats.branch_id'), count: int(branch.count, 'stats.count') };
        }).filter((branch) => branch.count > 0),
    };
}
