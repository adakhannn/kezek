/**
 * Payouts to masters (docs/FINANCE_RULES.md «Выплаты мастерам», 20261218090000): an append-only ledger
 * of payouts, advances and corrections. Managers record and read; a master reads their own.
 * The SQL functions check the actor and the business again; their errors become fixed messages.
 */
import { isUuid } from '@shared-client/validation';
import { NextResponse } from 'next/server';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getStaffContextForRequest } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { getRouteParamUuid } from '@/lib/routeParams';
import { sectionOffFailure } from '@/lib/sections/sectionOff';
import { getServiceClient } from '@/lib/supabaseService';
import { nullableArg, type DbRpcClient } from '@/lib/supabaseTypes';
import { validateQuery, validateRequest } from '@/lib/validation/apiValidation';
import { businessPayoutsQuerySchema, recordStaffPayoutSchema, staffPayoutsQuerySchema } from '@/lib/validation/schemas';
import { withManagerContext } from '@/lib/withManagerContext';

export type PayoutKind = 'payout' | 'advance' | 'correction';
export type PayoutMethod = 'cash' | 'card' | 'transfer';

export type StaffPayout = {
    id: string; staffId: string; branchId: string | null; kind: PayoutKind; amount: number; method: PayoutMethod;
    reason: string | null; paidAt: string; createdBy: string | null; createdByName: string | null; createdAt: string;
};

export type StaffPayoutTotals = {
    /** Master share of the closed shifts of the period (after the hourly minimum). */
    masterShare: number;
    /** Card and transfer tips: they arrived in the salon's account and are owed to the master (20261220090100). */
    tips: number;
    /** Cash tips (a package line's tip included): handed over on the spot, not accrued. */
    tipsCash?: number;
    /** masterShare + tips («Начислено»). */
    accrued: number;
    /** Payouts of the period, corrections included («Выплачено»). */
    paid: number;
    /** accrued - paid («К выплате» for the period). */
    toPay: number;
    /** Everything accrued minus everything paid up to the end of the period. */
    outstanding: number;
    closedShifts: number;
    openShifts: number;
    byKind: Record<PayoutKind, number>;
};

export type StaffPayoutsReport = { staffId: string; dateFrom: string; dateTo: string; totals: StaffPayoutTotals; payouts: StaffPayout[] };

export type BusinessPayoutsRow = {
    staffId: string; staffName: string | null; isActive: boolean;
    masterShare: number; tips: number; tipsCash?: number; accrued: number; paid: number; toPay: number; outstanding: number; openShifts: number;
};
export type BusinessPayoutsSummary = { dateFrom: string; dateTo: string; branchId: string | null; staff: BusinessPayoutsRow[] };

type Failure = { status: 400 | 403 | 409 | 500; error: 'validation' | 'forbidden' | 'conflict' | 'internal' | 'section_off'; message: string; details?: Record<string, unknown> };
type Result<T> = { ok: true; data: T } | ({ ok: false } & Failure);
type RpcError = { code?: string; message?: string } | null;

/** The SQL error as a fixed public message; the database text is logged, never returned. */
export function mapPayoutError(error: RpcError, fallback: string): Failure {
    const message = error?.message ?? '';
    const off = sectionOffFailure(error, 'finance');
    if (off) return { status: off.status, error: off.error, message: off.message, details: off.details };
    if (message.includes('PAYOUT_REASON_REQUIRED')) return { status: 400, error: 'validation', message: serverStaffRu['server.staff.payoutReasonRequired'] };
    if (message.includes('PAYOUT_DATE_INVALID')) return { status: 400, error: 'validation', message: serverStaffRu['server.staff.payoutDateInvalid'] };
    if (message.includes('PAYOUT_INVALID')) return { status: 400, error: 'validation', message: serverStaffRu['server.staff.payoutInvalid'] };
    if (message.includes('PAYOUT_REQUEST_CONFLICT')) return { status: 409, error: 'conflict', message: serverStaffRu['server.staff.payoutRequestConflict'] };
    if (message.includes('REPORT_SCOPE_OR_RANGE_INVALID')) return { status: 400, error: 'validation', message: serverStaffRu['server.staff.reportPeriodInvalid'] };
    if (message.includes('PAYOUT_SCOPE_INVALID')) return { status: 403, error: 'forbidden', message: serverStaffRu['server.staff.payoutScopeInvalid'] };
    if (error?.code === '42501' || message.includes('FINANCE_FORBIDDEN') || message.includes('REPORT_SCOPE_INVALID')) {
        return { status: 403, error: 'forbidden', message: serverStaffRu['server.staff.payoutsForbidden'] };
    }
    return { status: 500, error: 'internal', message: fallback };
}

function periodInvalid(dateFrom: string, dateTo: string): Failure | null {
    return dateTo < dateFrom ? { status: 400, error: 'validation', message: serverStaffRu['server.staff.reportPeriodInvalid'] } : null;
}

export async function recordStaffPayout(client: DbRpcClient, input: {
    bizId: string; actorId: string; staffId: string; kind: PayoutKind; amount: number; method: PayoutMethod;
    reason?: string | null; paidAt?: string | null; branchId?: string | null; requestId?: string | null;
}): Promise<Result<StaffPayout & { replayed: boolean }>> {
    const { data, error } = await client.rpc('record_staff_payout', {
        p_biz_id: input.bizId, p_actor_id: input.actorId, p_staff_id: input.staffId, p_kind: input.kind,
        p_amount: input.amount, p_method: input.method, p_reason: nullableArg(input.reason ?? null),
        p_paid_at: nullableArg(input.paidAt ?? null), p_branch_id: nullableArg(input.branchId ?? null),
        p_request_id: nullableArg(input.requestId ?? null),
    });
    if (error) {
        const failure = mapPayoutError(error, serverStaffRu['server.staff.payoutRecordFailed']);
        if (failure.status === 500) logError('StaffPayouts', 'record_staff_payout failed', error);
        return { ok: false, ...failure };
    }
    const payout = data as (StaffPayout & { replayed: boolean }) | null;
    if (!payout || typeof payout.id !== 'string') {
        logError('StaffPayouts', 'record_staff_payout returned an unexpected shape', { type: typeof data });
        return { ok: false, status: 500, error: 'internal', message: serverStaffRu['server.staff.payoutRecordFailed'] };
    }
    return { ok: true, data: payout };
}

export async function readStaffPayouts(client: DbRpcClient, scope: {
    bizId: string; actorId: string; staffId: string; dateFrom: string; dateTo: string;
}): Promise<Result<StaffPayoutsReport>> {
    const invalid = periodInvalid(scope.dateFrom, scope.dateTo);
    if (invalid) return { ok: false, ...invalid };
    const { data, error } = await client.rpc('read_staff_payouts', {
        p_biz_id: scope.bizId, p_actor_id: scope.actorId, p_staff_id: scope.staffId, p_date_from: scope.dateFrom, p_date_to: scope.dateTo,
    });
    if (error) {
        const failure = mapPayoutError(error, serverStaffRu['server.staff.payoutsFailed']);
        if (failure.status === 500) logError('StaffPayouts', 'read_staff_payouts failed', error);
        return { ok: false, ...failure };
    }
    const report = data as StaffPayoutsReport | null;
    if (!report || !report.totals || !Array.isArray(report.payouts)) {
        logError('StaffPayouts', 'read_staff_payouts returned an unexpected shape', { type: typeof data });
        return { ok: false, status: 500, error: 'internal', message: serverStaffRu['server.staff.payoutsFailed'] };
    }
    return { ok: true, data: report };
}

export async function readBusinessPayoutsSummary(client: DbRpcClient, scope: {
    bizId: string; actorId: string; dateFrom: string; dateTo: string; branchId?: string | null;
}): Promise<Result<BusinessPayoutsSummary>> {
    const invalid = periodInvalid(scope.dateFrom, scope.dateTo);
    if (invalid) return { ok: false, ...invalid };
    const { data, error } = await client.rpc('read_business_payouts_summary', {
        p_biz_id: scope.bizId, p_actor_id: scope.actorId, p_date_from: scope.dateFrom, p_date_to: scope.dateTo,
        p_branch_id: nullableArg(scope.branchId ?? null),
    });
    if (error) {
        const failure = mapPayoutError(error, serverStaffRu['server.staff.payoutsFailed']);
        if (failure.status === 500) logError('StaffPayouts', 'read_business_payouts_summary failed', error);
        return { ok: false, ...failure };
    }
    const summary = data as BusinessPayoutsSummary | null;
    if (!summary || !Array.isArray(summary.staff)) {
        logError('StaffPayouts', 'read_business_payouts_summary returned an unexpected shape', { type: typeof data });
        return { ok: false, status: 500, error: 'internal', message: serverStaffRu['server.staff.payoutsFailed'] };
    }
    return { ok: true, data: summary };
}

async function invalidQuery(response: Response): Promise<NextResponse> {
    const json = (await response.json()) as { message?: string };
    return createErrorResponse('validation', json.message || 'Validation failed', json, 400);
}

function respond<T>(result: Result<T>): NextResponse {
    if (!result.ok) return createErrorResponse(result.error, result.message, result.details, result.status);
    return createSuccessResponse(result.data);
}

/** GET /api/dashboard/staff/[id]/payouts?dateFrom&dateTo: managers of the master's business. */
export async function runStaffPayoutsListHttp(req: Request, context: unknown): Promise<NextResponse> {
    const staffId = await getRouteParamUuid(context, 'id');
    const query = validateQuery(new URL(req.url), staffPayoutsQuerySchema);
    if (!query.success) return invalidQuery(query.response);
    return withManagerContext(req, 'StaffPayouts', async ({ admin, bizId, userId }) =>
        respond(await readStaffPayouts(admin, { bizId, actorId: userId, staffId, ...query.data })));
}

/** POST /api/dashboard/staff/[id]/payouts: one record; Idempotency-Key (UUID) makes a retry safe. */
export async function runStaffPayoutCreateHttp(req: Request, context: unknown): Promise<NextResponse> {
    const staffId = await getRouteParamUuid(context, 'id');
    const requestId = req.headers.get('idempotency-key')?.trim() || null;
    if (requestId && !isUuid(requestId)) {
        return createErrorResponse('validation', serverBookingRu['server.booking.packageIdempotencyKeyInvalid'], undefined, 400);
    }
    const body = await validateRequest(req, recordStaffPayoutSchema);
    if (!body.success) return body.response;
    return withManagerContext(req, 'StaffPayouts', async ({ admin, bizId, userId }) =>
        respond(await recordStaffPayout(admin, { bizId, actorId: userId, staffId, requestId, ...body.data })));
}

/** GET /api/dashboard/finance/payouts?dateFrom&dateTo&branchId: every master of the business. */
export async function runBusinessPayoutsHttp(req: Request): Promise<NextResponse> {
    const query = validateQuery(new URL(req.url), businessPayoutsQuerySchema);
    if (!query.success) return invalidQuery(query.response);
    return withManagerContext(req, 'BusinessPayouts', async ({ admin, bizId, userId }) =>
        respond(await readBusinessPayoutsSummary(admin, { bizId, actorId: userId, ...query.data })));
}

/** GET /api/staff/payouts?dateFrom&dateTo: the signed-in master's own payouts (cookie or Bearer). */
export async function runMyPayoutsHttp(req: Request): Promise<NextResponse> {
    const query = validateQuery(new URL(req.url), staffPayoutsQuerySchema);
    if (!query.success) return invalidQuery(query.response);
    const staff = await getStaffContextForRequest(req, 'StaffPayouts');
    return respond(await readStaffPayouts(getServiceClient(), {
        bizId: staff.bizId, actorId: staff.userId, staffId: staff.staffId, ...query.data,
    }));
}
