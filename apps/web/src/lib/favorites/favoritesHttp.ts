import { FAVORITES_LIMIT } from '@shared-client/favorites';
import type { NextResponse } from 'next/server';

import { favoritesEnabled } from './favoritesConfig';
import { mapBusinessFavoriteStats, mapFavoriteAdd, mapFavoriteIds, mapFavoriteList, mapFavoriteRemove } from './favoritesMappers';
import { callFavorite, type FavoriteDb } from './favoritesService';

import { serverFavoritesRu } from '@/app/_components/i18n/dictionaries/serverFavorites.ru';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { getRouteParam } from '@/lib/routeParams';
import { localizeApiResponse } from '@/lib/serverMessages';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP boundary of favorites («Избранное», favorites CONTRACT §3A). Gate: FAVORITES_ENABLED (503 service_unavailable
 * before auth, so an anonymous probe also learns «off»). Clients: the web session cookie or the app's Bearer token
 * (createRequestSupabaseClient); the user id is p_client. Managers: getBizContextForManagers (current business).
 * Every answer is { ok, data | error } with Cache-Control: private, no-store; writes use the normal rate limit.
 */

const m = serverFavoritesRu;
export const FAVORITES_CACHE_CONTROL = 'private, no-store';
export const FAVORITES_RETRY_AFTER_SECONDS = '5';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const unavailable = () => featureDisabledResponse(m['server.favorites.unavailable']);
const invalid = () => createErrorResponse('validation', m['server.favorites.invalid'], undefined, 400);
const unauthorized = () => createErrorResponse('unauthorized', m['server.favorites.unauthorized'], undefined, 401);

type RouteContext = unknown;
type Handler = (req: Request, context: RouteContext) => Promise<NextResponse>;

function db(): FavoriteDb {
    return getServiceClient() as unknown as FavoriteDb;
}

/**
 * A route handler: error handling and localized messages, the normal budget for writes, and
 * Cache-Control: private, no-store on every answer (the rate-limit refusal included).
 */
export function favoritesRoute(scope: string, routeId: string, handler: Handler, options: { write: boolean }) {
    return async (req: Request, context?: RouteContext): Promise<Response> => {
        const run = () => withErrorHandler(scope, () => handler(req, context));
        const response = options.write
            ? await withRateLimit(req, RateLimitConfigs.normal, run, routeId)
            : await localizeApiResponse(await run());
        response.headers.set('Cache-Control', FAVORITES_CACHE_CONTROL);
        // 503 (favorite_busy, or the gate) is worth a retry a little later; 429 already carries its own value.
        if (response.status === 503 && !response.headers.has('Retry-After')) response.headers.set('Retry-After', FAVORITES_RETRY_AFTER_SECONDS);
        return response;
    };
}

/** The signed-in client (cookie or Bearer), or null. */
async function clientId(req: Request): Promise<string | null> {
    const supabase = await createRequestSupabaseClient(req);
    const { data, error } = await supabase.auth.getUser();
    return error ? null : data.user?.id ?? null;
}

async function branchParam(context: RouteContext): Promise<string | null> {
    const value = await getRouteParam(context, 'branchId');
    return value && UUID.test(value) ? value.toLowerCase() : null;
}

/** GET /api/me/favorites → { items, limit } */
export async function runFavoritesListHttp(req: Request): Promise<NextResponse> {
    if (!favoritesEnabled()) return unavailable();
    const client = await clientId(req);
    if (!client) return unauthorized();
    const result = await callFavorite(db(), 'favorite_list', { p_client: client }, 'MeFavorites', mapFavoriteList);
    if (!result.ok) return result.response;
    return createSuccessResponse({ items: result.data, limit: FAVORITES_LIMIT });
}

/** GET /api/me/favorites/ids → { branchIds } */
export async function runFavoriteIdsHttp(req: Request): Promise<NextResponse> {
    if (!favoritesEnabled()) return unavailable();
    const client = await clientId(req);
    if (!client) return unauthorized();
    const result = await callFavorite(db(), 'favorite_branch_ids', { p_client: client }, 'MeFavoriteIds', mapFavoriteIds);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** PUT /api/me/favorites/[branchId] → { favorite: true, added, count } */
export async function runFavoriteAddHttp(req: Request, context: RouteContext): Promise<NextResponse> {
    if (!favoritesEnabled()) return unavailable();
    const branchId = await branchParam(context);
    if (!branchId) return invalid();
    const client = await clientId(req);
    if (!client) return unauthorized();
    const result = await callFavorite(db(), 'favorite_add', { p_client: client, p_branch: branchId }, 'MeFavoriteAdd', mapFavoriteAdd);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** DELETE /api/me/favorites/[branchId] → { favorite: false, removed, count } */
export async function runFavoriteRemoveHttp(req: Request, context: RouteContext): Promise<NextResponse> {
    if (!favoritesEnabled()) return unavailable();
    const branchId = await branchParam(context);
    if (!branchId) return invalid();
    const client = await clientId(req);
    if (!client) return unauthorized();
    const result = await callFavorite(db(), 'favorite_remove', { p_client: client, p_branch: branchId }, 'MeFavoriteRemove', mapFavoriteRemove);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** GET /api/dashboard/favorites → { total, branches } (no names or contacts) */
export async function runDashboardFavoritesHttp(): Promise<NextResponse> {
    if (!favoritesEnabled()) return unavailable();
    const { bizId } = await getBizContextForManagers();
    const result = await callFavorite(db(), 'business_favorite_stats', { p_biz: bizId }, 'DashboardFavorites', mapBusinessFavoriteStats);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}
