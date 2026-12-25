import type { NextResponse } from 'next/server';

import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { createErrorResponse, featureDisabledResponse } from '@/lib/apiErrorHandler';
import { isConflictSqlState } from '@/lib/sqlConflict';

/** The refusals of the desk's SQL commands (20261231320000, 20261231790000) as public answers. The codes are what the screens act on. */
const m = serverReceptionRu;
type Failure = readonly [code: string, message: string, status: number];
const FAILURES: Readonly<Record<string, Failure>> = {
    DESK_DEVICE: ['desk_disconnected', m['server.reception.disconnected'], 401],
    DESK_KEY_OLD: ['desk_disconnected', m['server.reception.disconnected'], 401],
    DESK_LOCKED: ['desk_locked', m['server.reception.locked'], 423],
    DESK_BLOCKED: ['desk_blocked', m['server.reception.blocked'], 403],
    DESK_OFF: ['desk_off', m['server.reception.off'], 403],
    DESK_DAY: ['validation', m['server.reception.day'], 400],
    DESK_OWNER_ONLY: ['forbidden', m['server.reception.ownerOnly'], 403],
    DESK_FORBIDDEN: ['forbidden', m['server.reception.ownerOnly'], 403],
    DESK_CODE: ['desk_code', m['server.reception.code'], 404],
    DESK_DEVICES_LIMIT: ['desk_devices_limit', m['server.reception.devicesLimit'], 409],
    DESK_BRANCH: ['validation', m['server.reception.branch'], 400],
    DESK_NAME: ['validation', m['server.reception.name'], 400],
    DESK_PERSON: ['validation', m['server.reception.person'], 400],
    DESK_NOT_FOUND: ['not_found', m['server.reception.notFound'], 404],
    // The phone at the tablet, and the client's screen on it.
    DESK_QR_OLD: ['desk_qr_old', m['server.reception.qrOld'], 410],
    DESK_NOT_TEAM: ['desk_not_team', m['server.reception.notTeam'], 403],
    DESK_TAKEN: ['desk_taken', m['server.reception.taken'], 409],
    DESK_ASLEEP: ['desk_asleep', m['server.reception.asleep'], 409],
    DESK_NAME_REQUIRED: ['client_name_required', m['server.reception.nameRequired'], 400],
    DESK_VISIT_OVER: ['desk_visit_over', m['server.reception.visitOver'], 423],
    DESK_COMMAND: ['validation', m['server.reception.command'], 400],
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
