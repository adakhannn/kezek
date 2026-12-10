import type { NextResponse } from 'next/server';

import { ReturnReminderShapeError } from './returnRemindersMappers';

import { serverReturnRemindersRu } from '@/app/_components/i18n/dictionaries/serverReturnReminders.ru';
import { createErrorResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { isConflictSqlState } from '@/lib/sqlConflict';

/**
 * Return reminders over their service-only SQL functions (migrations 20261226090100/090200, return reminders
 * CONTRACT §2B, §3B). The client comes from the verified session of the HTTP boundary, the business from the
 * manager context, the link only from the request body (never a query). Invalid input (22023) and not found (P0002)
 * raise; a service of another business is 42501. Raw database text never leaves. Messages are Russian;
 * serverMessages.ts answers them in the language of the request.
 */

/** The rpc port of the service client (tests pass a fake). */
export type ReturnReminderDb = {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

type Failure = readonly [error: string, message: string, status: number];

const m = serverReturnRemindersRu;
const FAILED: Failure = ['internal', m['server.returnReminders.failed'], 500];
const BUSY: Failure = ['return_reminder_busy', m['server.returnReminders.busy'], 503];
const NOT_FOUND: Failure = ['not_found', m['server.returnReminders.serviceNotFound'], 404];
const INVALID: Failure = ['validation', m['server.returnReminders.invalid'], 400];

export type ReturnReminderResult<T> = { ok: true; data: T } | { ok: false; response: NextResponse };

function respond([code, message, status]: Failure): NextResponse {
    return createErrorResponse(code, message, undefined, status);
}

/** The public answer of a raised SQL error; unknown failures are logged (Sentry) without data. */
export function returnReminderRaisedResponse(error: { message: string; code?: string }, scope: string): NextResponse {
    if (error.code === 'P0002' || error.code === '42501') return respond(NOT_FOUND);
    if (error.code === '22023') return respond(INVALID);
    // Lock timeout or serialization: nothing committed; the same request may be retried.
    if (error.code === '55P03' || isConflictSqlState(error.code)) return respond(BUSY);
    // The env is on before the migrations are applied: the feature is not there yet, as with the flag off.
    if (error.code === 'PGRST202' || error.code === '42883' || error.code === '42P01' || error.code === '42703') {
        return featureDisabledResponse(m['server.returnReminders.unavailable']);
    }
    logError(scope, 'Return reminder command failed', { sqlState: error.code ?? null });
    return respond(FAILED);
}

/** Runs a return reminder RPC and maps its answer: data, or the public error response. */
export async function callReturnReminder<T>(
    db: ReturnReminderDb,
    name: string,
    args: Record<string, unknown>,
    scope: string,
    map: (value: unknown) => T,
): Promise<ReturnReminderResult<T>> {
    let result: Awaited<ReturnType<ReturnReminderDb['rpc']>>;
    try {
        result = await db.rpc(name, args);
    } catch (error) {
        logError(scope, 'Return reminder command could not be sent', { rpc: name, error: error instanceof Error ? error.name : 'unknown' });
        return { ok: false, response: respond(BUSY) };
    }
    if (result.error) return { ok: false, response: returnReminderRaisedResponse(result.error, scope) };
    try {
        return { ok: true, data: map(result.data) };
    } catch (error) {
        logError(scope, 'Return reminder command returned an unexpected result', {
            rpc: name, error: error instanceof ReturnReminderShapeError ? error.message : 'unknown',
        });
        return { ok: false, response: respond(FAILED) };
    }
}

/** The failure answer the HTTP boundary uses when a plain read (not an RPC) fails. */
export function returnReminderReadFailed(scope: string, error: { code?: string } | null): NextResponse {
    if (error && (error.code === '42703' || error.code === '42P01' || error.code === 'PGRST204')) {
        return featureDisabledResponse(m['server.returnReminders.unavailable']);
    }
    logError(scope, 'Return reminder read failed', { sqlState: error?.code ?? null });
    return respond(FAILED);
}
