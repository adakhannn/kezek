import type { NextResponse } from 'next/server';

import { favoritesEnabled } from './favoritesConfig';
import { FavoriteShapeError, mapBusinessFavoriteStats } from './favoritesMappers';

import { serverFavoritesRu } from '@/app/_components/i18n/dictionaries/serverFavorites.ru';
import { createErrorResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { isConflictSqlState } from '@/lib/sqlConflict';

/**
 * Favorites («Избранное») over their service-only SQL functions (migration 20261226090000, favorites CONTRACT §2A,
 * §3A). The client always comes from the verified session of the HTTP boundary (p_client), the business from the
 * manager context. Expected refusals come back as data ({ok:false, error:'FAVORITE_LIMIT', limit}); invalid input
 * (22023) and not found (P0002) raise. Raw database text never leaves. Messages are Russian; serverMessages.ts
 * answers them in the language of the request.
 */

/** The rpc port of the service client (tests pass a fake). */
export type FavoriteDb = {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

type Failure = readonly [error: string, message: string, status: number];

const m = serverFavoritesRu;
const FAILED: Failure = ['internal', m['server.favorites.failed'], 500];
const BUSY: Failure = ['favorite_busy', m['server.favorites.busy'], 503];
const NOT_FOUND: Failure = ['not_found', m['server.favorites.notFound'], 404];
const INVALID: Failure = ['validation', m['server.favorites.invalid'], 400];

export type FavoriteResult<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

function respond([code, message, status]: Failure, details?: unknown): NextResponse {
    return createErrorResponse(code, message, details, status);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** The public answer of a raised SQL error; unknown failures are logged (Sentry) without data. */
export function favoriteRaisedResponse(error: { message: string; code?: string }, scope: string): NextResponse {
    if (error.code === 'P0002') return respond(NOT_FOUND);
    if (error.code === '22023') return respond(INVALID);
    // Lock timeout or serialization: nothing committed; the same request may be retried.
    if (error.code === '55P03' || isConflictSqlState(error.code)) return respond(BUSY);
    // The env is on before the migration is applied: the feature is not there yet, as with FAVORITES_ENABLED off.
    if (error.code === 'PGRST202' || error.code === '42883' || error.code === '42P01') {
        return featureDisabledResponse(m['server.favorites.unavailable']);
    }
    logError(scope, 'Favorites command failed', { sqlState: error.code ?? null });
    return respond(FAILED);
}

/** The public answer of a refusal returned as data (only FAVORITE_LIMIT exists). */
export function favoriteRefusalResponse(payload: Record<string, unknown>, scope: string): NextResponse {
    if (payload.error === 'FAVORITE_LIMIT') {
        const limit = Number.isInteger(payload.limit) ? Number(payload.limit) : 100;
        return createErrorResponse('favorite_limit', m['server.favorites.limit'].replace('{limit}', String(limit)), { limit }, 409);
    }
    logError(scope, 'Favorites command returned an unknown refusal', { code: typeof payload.error === 'string' ? payload.error.slice(0, 40) : null });
    return respond(FAILED);
}

/** Runs a favorites RPC and maps its answer: data, or the public error response. `map` makes the HTTP shape. */
export async function callFavorite<T>(
    db: FavoriteDb,
    name: string,
    args: Record<string, unknown>,
    scope: string,
    map: (value: unknown) => T,
): Promise<FavoriteResult<T>> {
    let result: Awaited<ReturnType<FavoriteDb['rpc']>>;
    try {
        result = await db.rpc(name, args);
    } catch (error) {
        logError(scope, 'Favorites command could not be sent', { rpc: name, error: error instanceof Error ? error.name : 'unknown' });
        return { ok: false, response: respond(BUSY) };
    }
    if (result.error) return { ok: false, response: favoriteRaisedResponse(result.error, scope) };
    const data = result.data;
    if (isRecord(data) && data.ok === false) return { ok: false, response: favoriteRefusalResponse(data, scope) };
    try {
        return { ok: true, data: map(data) };
    } catch (error) {
        logError(scope, 'Favorites command returned an unexpected result', {
            rpc: name, error: error instanceof FavoriteShapeError ? error.message : 'unknown',
        });
        return { ok: false, response: respond(FAILED) };
    }
}

/**
 * «В избранном у N клиентов» of the dashboard home (favorites CONTRACT §3A): null when the flag is off or the read
 * failed (the home never fails because of it).
 */
export async function readBusinessFavoritesTotal(db: FavoriteDb, bizId: string): Promise<number | null> {
    if (!favoritesEnabled()) return null;
    try {
        const { data, error } = await db.rpc('business_favorite_stats', { p_biz: bizId });
        if (error) {
            logError('DashboardHome', 'Failed to read favorites stats', { bizId, sqlState: error.code ?? null });
            return null;
        }
        return mapBusinessFavoriteStats(data).total;
    } catch (error) {
        logError('DashboardHome', 'Failed to read favorites stats', { bizId, error: error instanceof Error ? error.name : 'unknown' });
        return null;
    }
}
