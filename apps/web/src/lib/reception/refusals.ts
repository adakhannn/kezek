import type { NextResponse } from 'next/server';

import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { createErrorResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import { isConflictSqlState } from '@/lib/sqlConflict';

/** The refusals of the desk's SQL commands (20261231320000) as public answers. The codes are what the screen acts on. */
const m = serverReceptionRu;
type Failure = readonly [code: string, message: string, status: number];
const FAILURES: Readonly<Record<string, Failure>> = {
    DESK_DEVICE: ['desk_disconnected', m['server.reception.disconnected'], 401],
    DESK_KEY_OLD: ['desk_disconnected', m['server.reception.disconnected'], 401],
    DESK_LOCKED: ['desk_locked', m['server.reception.locked'], 423],
    DESK_BLOCKED: ['desk_blocked', m['server.reception.blocked'], 403],
    DESK_OFF: ['desk_off', m['server.reception.off'], 403],
    DESK_DAY: ['validation', m['server.reception.day'], 400],
    DESK_BUSY: ['desk_busy', m['server.reception.busy'], 429],
    DESK_OWNER_ONLY: ['forbidden', m['server.reception.ownerOnly'], 403],
    DESK_FORBIDDEN: ['forbidden', m['server.reception.ownerOnly'], 403],
    DESK_CODE: ['desk_code', m['server.reception.code'], 404],
    DESK_DEVICES_LIMIT: ['desk_devices_limit', m['server.reception.devicesLimit'], 409],
    DESK_BRANCH: ['validation', m['server.reception.branch'], 400],
    DESK_NAME: ['validation', m['server.reception.name'], 400],
    DESK_PERSON: ['validation', m['server.reception.person'], 400],
    DESK_NOT_FOUND: ['not_found', m['server.reception.notFound'], 404],
    DESK_PIN_NOT_YOURS: ['forbidden', m['server.reception.pinNotYours'], 403],
};

export type SqlError = { message: string; code?: string };

/** Null: not a refusal of the desk. */
export function deskRefusal(error: SqlError): NextResponse | null {
    const known = FAILURES[error.message];
    return known ? createErrorResponse(known[0], known[1], undefined, known[2]) : null;
}

/** A known refusal as its public answer; anything else is thrown, logged by withErrorHandler and answered without its text. */
export function refusal(error: SqlError): NextResponse {
    const known = deskRefusal(error);
    if (known) return known;
    // Nothing was committed: the same press may be repeated.
    if (error.code === '55P03' || isConflictSqlState(error.code)) return createErrorResponse('desk_busy', m['server.reception.busy'], undefined, 409);
    throw error;
}

export const notConfigured = () => featureDisabledResponse(m['server.reception.unavailable'], 'desk_unavailable');
