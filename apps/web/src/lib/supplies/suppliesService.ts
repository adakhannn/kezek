import type { NextResponse } from 'next/server';

import { SupplyShapeError, mapRefusalDetails } from './suppliesMappers';

import { serverSuppliesRu } from '@/app/_components/i18n/dictionaries/serverSupplies.ru';
import { createErrorResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { isConflictSqlState } from '@/lib/sqlConflict';

/**
 * Supplies («Закупки») over their service-only SQL commands (migrations 20261225090000/090100, supplies
 * CONTRACT §2-§3). The actor always comes from the verified session of the HTTP boundary; SQL checks the
 * business, the branch, the master card and the role again and takes the locks (current round first, then
 * items). Expected refusals come back as data ({ok:false, error:'SUPPLY_…', …payload}) and are answered by the
 * mapping table of CONTRACT §3; only invalid input, forbidden and not found raise. Raw database text never
 * leaves. Messages are Russian; serverMessages.ts answers them in the language of the request.
 */

/** The rpc port of the service client (tests pass a fake). */
export type SupplyDb = {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

type Failure = readonly [error: string, message: string, status: number];

const m = serverSuppliesRu;
const FAILED: Failure = ['internal', m['server.supplies.failed'], 500];
const BUSY: Failure = ['supply_busy', m['server.supplies.busy'], 503];

/** Raised codes (22023 / 42501 / P0002). */
const RAISED: Readonly<Record<string, Failure>> = {
    SUPPLY_INVALID: ['validation', m['server.supplies.invalid'], 400],
    SUPPLY_FORBIDDEN: ['forbidden', m['server.supplies.forbidden'], 403],
    SUPPLY_NOT_FOUND: ['not_found', m['server.supplies.notFound'], 404],
};

/** Refusals returned as data (CONTRACT §3 error mapping). */
export const SUPPLY_REFUSALS: Readonly<Record<string, Failure>> = {
    SUPPLY_DUPLICATE: ['supply_duplicate', m['server.supplies.duplicate'], 409],
    SUPPLY_LIMIT: ['supply_limit', m['server.supplies.limit'], 409],
    SUPPLY_ADD_DISABLED: ['supply_add_disabled', m['server.supplies.addDisabled'], 403],
    SUPPLY_ROUND_DONE: ['supply_round_done', m['server.supplies.roundDone'], 409],
    SUPPLY_BRANCH_INACTIVE: ['supply_branch_inactive', m['server.supplies.branchInactive'], 409],
    SUPPLY_NOT_PENDING: ['supply_not_pending', m['server.supplies.notPending'], 409],
    SUPPLY_DATE_PAST: ['supply_date_past', m['server.supplies.datePast'], 400],
    SUPPLY_EMPTY: ['supply_empty', m['server.supplies.empty'], 409],
    SUPPLY_NOT_SHOPPING: ['supply_not_shopping', m['server.supplies.notShopping'], 409],
};

export type SupplyResult<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

function respond([code, message, status]: Failure, details?: unknown): NextResponse {
    return createErrorResponse(code, message, details, status);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** The public answer of a raised SQL error; unknown failures are logged (Sentry) without data. */
export function supplyRaisedResponse(error: { message: string; code?: string }, scope: string): NextResponse {
    const raised = RAISED[error.message];
    if (raised) return respond(raised);
    // Lock timeout or serialization: nothing committed; the same request may be retried.
    if (error.code === '55P03' || isConflictSqlState(error.code)) return respond(BUSY);
    // The env is on before the migration is applied: the feature is not there yet, as with SUPPLIES_ENABLED off.
    if (error.code === 'PGRST202' || error.code === '42883' || error.code === '42P01') {
        return featureDisabledResponse(serverSuppliesRu['server.supplies.unavailable']);
    }
    logError(scope, 'Supplies command failed', { sqlState: error.code ?? null });
    return respond(FAILED);
}

/** The public answer of a refusal returned as data. */
export function supplyRefusalResponse(payload: Record<string, unknown>, scope: string): NextResponse {
    const code = typeof payload.error === 'string' ? payload.error : '';
    const failure = SUPPLY_REFUSALS[code];
    if (!failure) {
        logError(scope, 'Supplies command returned an unknown refusal', { code: code.slice(0, 40) });
        return respond(FAILED);
    }
    let details: Record<string, unknown> | undefined;
    try {
        details = mapRefusalDetails(code, payload);
    } catch (error) {
        logError(scope, 'Supplies refusal had an unexpected payload', { code, error: error instanceof Error ? error.name : 'unknown' });
        details = undefined;
    }
    const message = code === 'SUPPLY_LIMIT'
        ? failure[1].replace('{limit}', String(details?.limit ?? 200))
        : failure[1];
    return createErrorResponse(failure[0], message, details, failure[2]);
}

/** Runs a supplies RPC and maps its answer: data, or the public error response. `map` makes the HTTP shape. */
export async function callSupply<T>(
    db: SupplyDb,
    name: string,
    args: Record<string, unknown>,
    scope: string,
    map: (value: unknown) => T,
): Promise<SupplyResult<T>> {
    let result: Awaited<ReturnType<SupplyDb['rpc']>>;
    try {
        result = await db.rpc(name, args);
    } catch (error) {
        logError(scope, 'Supplies command could not be sent', { rpc: name, error: error instanceof Error ? error.name : 'unknown' });
        return { ok: false, response: respond(BUSY) };
    }
    if (result.error) return { ok: false, response: supplyRaisedResponse(result.error, scope) };
    const data = result.data;
    if (isRecord(data) && data.ok === false) return { ok: false, response: supplyRefusalResponse(data, scope) };
    try {
        return { ok: true, data: map(data) };
    } catch (error) {
        logError(scope, 'Supplies command returned an unexpected result', {
            rpc: name, error: error instanceof SupplyShapeError ? error.message : 'unknown',
        });
        return { ok: false, response: respond(FAILED) };
    }
}
