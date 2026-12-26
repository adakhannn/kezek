/*
 * The client map of salons (MapScreen.tsx): data from GET /api/branches/map, the category filter,
 * the message bridge with the Yandex map page in the WebView (branchMapHtml.ts) and what the
 * native card of a chosen branch offers. Pure functions only, so the contract is unit-tested.
 */
import { categoryName } from '@shared-client/categoryNames';

import type { Locale } from '../../i18n/locale';
import { branchDirectionsUrl } from '../../lib/branchMap';
import {
    isValidLatLon,
    MAP_LOAD_ERROR_REASONS,
    type MapLoadErrorReason,
} from '../../lib/yandexMaps/shared';

/** Every event the page posts carries this tag; other messages are ignored. */
export const BRANCH_MAP_SOURCE = 'kezek-branch-map';

/** A row of GET /api/branches/map (apps/web/src/lib/branchesMapService.ts, BranchMapItem). */
export type BranchMapItem = {
    id: string;
    businessId: string;
    businessName: string;
    businessSlug: string | null;
    branchName: string;
    address: string | null;
    lat: number;
    lon: number;
    categoryId: string | null;
    categoryName: string | null;
    /** The salon cover (businesses.cover_url via /branches/map `businessCoverUrl`); missing on older servers. */
    businessCoverUrl?: string | null;
    /** The salon logo (the thumb after the cover) and the public rating fields (W6); missing on older servers. */
    businessLogoUrl?: string | null;
    reviewAvg?: number | null;
    reviewCount?: number;
};

function text(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed || null;
}

function finiteNumber(value: unknown): number | null {
    const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
    return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

/** The answer of /branches/map as rows; a branch without an id or valid coordinates is skipped. */
export function normalizeBranchMapRows(payload: unknown): BranchMapItem[] {
    const rows = Array.isArray(payload)
        ? payload
        : payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
          ? (payload as { data: unknown[] }).data
          : [];
    const seen = new Set<string>();
    const items: BranchMapItem[] = [];
    for (const raw of rows) {
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as Record<string, unknown>;
        const id = text(row.id);
        const lat = typeof row.lat === 'string' ? Number(row.lat) : row.lat;
        const lon = typeof row.lon === 'string' ? Number(row.lon) : row.lon;
        if (!id || seen.has(id) || !isValidLatLon(lat, lon)) continue;
        // 0,0 is what an unset coordinate turns into on the server, not a salon in the ocean.
        if (lat === 0 && lon === 0) continue;
        seen.add(id);
        items.push({
            id,
            businessId: text(row.businessId) ?? '',
            businessName: text(row.businessName) ?? '',
            businessSlug: text(row.businessSlug),
            branchName: text(row.branchName) ?? '',
            address: text(row.address),
            lat: lat as number,
            lon: lon as number,
            categoryId: text(row.categoryId),
            categoryName: text(row.categoryName),
            businessCoverUrl: text(row.businessCoverUrl),
            businessLogoUrl: text(row.businessLogoUrl),
            reviewAvg: finiteNumber(row.reviewAvg),
            reviewCount: finiteNumber(row.reviewCount) ?? 0,
        });
    }
    return items;
}

/** The chip key of "Все". Category ids are UUIDs or slugs, never this. */
export const ALL_CATEGORIES = '__all__';

export type BranchMapCategory = { id: string; label: string; count: number };

/** The categories present in the data, as on the website (named in the language of the app), by label. */
export function branchMapCategories(branches: readonly BranchMapItem[], locale: Locale = 'ru'): BranchMapCategory[] {
    const byId = new Map<string, BranchMapCategory>();
    for (const branch of branches) {
        if (!branch.categoryId) continue;
        const existing = byId.get(branch.categoryId);
        if (existing) existing.count += 1;
        else byId.set(branch.categoryId, { id: branch.categoryId, label: categoryName(branch.categoryId, branch.categoryName, locale), count: 1 });
    }
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, locale));
}

export function filterBranchesByCategory(branches: readonly BranchMapItem[], categoryId: string): BranchMapItem[] {
    if (!categoryId || categoryId === ALL_CATEGORIES) return [...branches];
    return branches.filter((branch) => branch.categoryId === categoryId);
}

/* ===================== WebView <-> React Native ===================== */

/** WebView -> React Native. */
export type BranchMapEvent =
    | { type: 'ready' }
    | { type: 'select'; id: string }
    | { type: 'mapTap' }
    | { type: 'error'; reason: MapLoadErrorReason };

/** A marker as the page gets it: only what it draws (`free`: a free start today, the violet core). */
export type BranchMarker = { id: string; lat: number; lon: number; free?: boolean };

/** React Native -> WebView. */
export type BranchMapCommand =
    | { type: 'setBranches'; branches: BranchMarker[]; fit: boolean }
    /** focus: also centre the map on the salon (chosen in the list). */
    | { type: 'select'; id: string | null; focus?: boolean }
    | { type: 'showUser'; lat: number; lon: number };

/** A posted message as a typed event; null for anything the map page did not produce. */
export function parseBranchMapMessage(data: string): BranchMapEvent | null {
    let raw: unknown;
    try {
        raw = JSON.parse(data);
    } catch {
        return null;
    }
    if (!raw || typeof raw !== 'object') return null;
    const message = raw as Record<string, unknown>;
    if (message.source !== BRANCH_MAP_SOURCE) return null;

    switch (message.type) {
        case 'ready':
            return { type: 'ready' };
        case 'select': {
            const id = text(message.id);
            return id ? { type: 'select', id } : null;
        }
        case 'mapTap':
            return { type: 'mapTap' };
        case 'error':
            return {
                type: 'error',
                reason: MAP_LOAD_ERROR_REASONS.includes(message.reason as MapLoadErrorReason) ? (message.reason as MapLoadErrorReason) : 'init',
            };
        default:
            return null;
    }
}

/**
 * The script for WebView.injectJavaScript: the command travels as a JSON string literal and the
 * page parses it, so no value is ever evaluated as code.
 */
export function buildBranchMapCommand(command: BranchMapCommand): string {
    const payload = JSON.stringify(JSON.stringify(command));
    return `window.__kezekBranchMap && window.__kezekBranchMap.run(${payload}); true;`;
}

/**
 * The markers of the visible branches; `fit` zooms the map to show all of them. `freeIds`: the
 * branches with a free start today (package S3), marked `free` for the violet core.
 */
export function markersCommand(branches: readonly BranchMapItem[], fit: boolean, freeIds?: ReadonlySet<string>): BranchMapCommand {
    return {
        type: 'setBranches',
        branches: branches.map(({ id, lat, lon }) => (freeIds?.has(id) ? { id, lat, lon, free: true } : { id, lat, lon })),
        fit,
    };
}

/* ===================== the card of a chosen branch ===================== */

export type BranchCardActions = {
    /**
     * «Записаться»: the salon page on this branch (direction C §5.8: services are chosen there; the
     * website's /b/<slug>?branch=).
     */
    booking: { slug: string; branch: string; previewName?: string } | null;
    /** «Страница салона». */
    business: { slug: string; previewName?: string } | null;
    /** «Маршрут»: directions in the phone's maps app, as on the booking card. */
    directionsUrl: string | null;
};

/** What the card offers; a branch whose business has no public page offers no booking. */
export function branchCardActions(branch: BranchMapItem, os?: string): BranchCardActions {
    const slug = branch.businessSlug;
    const previewName = branch.businessName || undefined;
    return {
        booking: slug ? { slug, branch: branch.id, previewName } : null,
        business: slug ? { slug, previewName } : null,
        directionsUrl: branchDirectionsUrl({ lat: branch.lat, lon: branch.lon, name: branch.businessName }, os),
    };
}

/* ===================== the list and «Рядом со мной» ===================== */

/** How many salons GET /api/branches/nearby returns at most (its MAX_LIMIT); radius is its default 20 km. */
export const NEARBY_LIMIT = 50;
export const NEARBY_RADIUS_KM = 20;

/** GET /api/branches/nearby for the phone's position; categories are filtered on the phone, as on the map. */
/** `audience`: the client's side (docs/AUDIENCE_SPLIT.md); null or omitted lists every salon. */
export function nearbyEndpoint(lat: number, lon: number, audience?: string | null): string {
    const params = new URLSearchParams({ lat: String(lat), lon: String(lon), limit: String(NEARBY_LIMIT) });
    if (audience) params.set('audience', audience);
    return `/branches/nearby?${params.toString()}`;
}

export type NearbyDistance = { id: string; distanceKm: number };

/** The answer of /branches/nearby as id + distance, nearest first (the server sorts; kept stable here). */
export function normalizeNearbyRows(payload: unknown): NearbyDistance[] {
    const rows = Array.isArray(payload)
        ? payload
        : payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
          ? (payload as { data: unknown[] }).data
          : [];
    const valid = new Set(normalizeBranchMapRows(rows).map((row) => row.id));
    const result: NearbyDistance[] = [];
    for (const raw of rows) {
        const row = raw as Record<string, unknown>;
        const id = typeof row?.id === 'string' ? row.id.trim() : '';
        const distanceKm = typeof row?.distanceKm === 'number' ? row.distanceKm : Number(row?.distanceKm);
        if (!valid.has(id) || !Number.isFinite(distanceKm) || distanceKm < 0) continue;
        if (result.some((item) => item.id === id)) continue;
        result.push({ id, distanceKm });
    }
    return result.sort((a, b) => a.distanceKm - b.distanceKm);
}

export type BranchListEntry = { branch: BranchMapItem; distanceKm: number | null };

/**
 * The rows of the list: without a position the order of the map data; with one, the salons
 * around the phone nearest first (with their distance), then the rest in the usual order.
 */
export function branchListEntries(branches: readonly BranchMapItem[], nearby: readonly NearbyDistance[] | null): BranchListEntry[] {
    if (!nearby || nearby.length === 0) return branches.map((branch) => ({ branch, distanceKm: null }));
    const byId = new Map(branches.map((branch) => [branch.id, branch]));
    const near: BranchListEntry[] = [];
    const seen = new Set<string>();
    for (const item of nearby) {
        const branch = byId.get(item.id);
        if (!branch || seen.has(item.id)) continue;
        seen.add(item.id);
        near.push({ branch, distanceKm: item.distanceKm });
    }
    return [...near, ...branches.filter((branch) => !seen.has(branch.id)).map((branch) => ({ branch, distanceKm: null }))];
}

/**
 * A distance for people: «350 м» under a kilometre (to 10 m), «1,2 км» under ten, «14 км» beyond.
 * Returns the dictionary key and the number already in the language's format.
 */
export function formatDistance(distanceKm: number, locale: string): { key: 'booking.map.distance.m' | 'booking.map.distance.km'; value: string } {
    const numberLocale = locale === 'en' ? 'en-US' : 'ru-RU';
    if (distanceKm < 1) {
        const meters = Math.max(10, Math.round((distanceKm * 1000) / 10) * 10);
        return { key: 'booking.map.distance.m', value: new Intl.NumberFormat(numberLocale, { maximumFractionDigits: 0 }).format(Math.min(meters, 990)) };
    }
    const digits = distanceKm < 10 ? 1 : 0;
    return {
        key: 'booking.map.distance.km',
        value: new Intl.NumberFormat(numberLocale, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(distanceKm),
    };
}
