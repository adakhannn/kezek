/**
 * Visit packages as a prepayment (docs/FINANCE_RULES.md «Пакеты визитов», 20261219090000): the owner report
 * of package sales, visits and the advance still owed, and the undo of a wrongly debited visit.
 * The SQL functions check the actor and the business again; their errors become fixed messages.
 */
import { NextResponse } from 'next/server';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { getRouteParamUuid } from '@/lib/routeParams';
import { nullableArg, type DbRpcClient } from '@/lib/supabaseTypes';
import { validateQuery, validateRequest } from '@/lib/validation/apiValidation';
import { revertVisitPackageUseSchema, visitPackageFinanceQuerySchema } from '@/lib/validation/schemas';
import { withManagerContext } from '@/lib/withManagerContext';

export type PackagePaymentMethod = 'cash' | 'card' | 'transfer';

export type VisitPackageSale = {
    id: string; soldAt: string; clientName: string | null; planName: string | null; salePrice: number;
    paymentMethod: PackagePaymentMethod; branchId: string | null; visitsTotal: number; remainingVisits: number;
    validUntil: string; soldByName: string | null;
    /** Set once the sale was cancelled (D2); the sale stays in the period, the refund is in refunds. */
    cancelledAt?: string | null; refundAmount?: number | null;
};

/** A sale cancelled in the period, with what was returned to the client (D2). */
export type VisitPackageRefund = {
    id: string; cancelledAt: string; soldAt: string; clientName: string | null; planName: string | null;
    salePrice: number | null; refundAmount: number; paymentMethod: PackagePaymentMethod | null; branchId: string | null;
    reason: string | null; cancelledByName: string | null;
};

export type VisitPackageUse = {
    id: string; packageId: string; bookingId: string | null; usedAt: string; clientName: string | null;
    planName: string | null;
    /** What the visit was worth: sale price / visits for a prepaid package, the charged price for a discount card. */
    visitAmount: number | null;
    prepaid: boolean; revertedAt: string | null; revertReason: string | null; revertedByName: string | null;
    /** Set when the package's sale was cancelled (20261227090200): its visits cannot be reverted any more. */
    packageCancelled?: boolean;
    packageCancelledAt?: string | null;
};

export type VisitPackageFinance = {
    dateFrom: string; dateTo: string; branchId: string | null;
    /** Package sales of the period by the sale date («Продажи пакетов»); not service turnover. */
    sales: { count: number; total: number } & Record<PackagePaymentMethod, number>;
    /** Refunds of the period by the cancel date (D2); sales stay gross. */
    refunds?: { count: number; total: number } & Record<PackagePaymentMethod, number>;
    refundsList?: VisitPackageRefund[];
    /** The day the advance balance is computed for: the end of the period, or today for a period running into the future. */
    asOf?: string;
    /** Sale price not yet used by visits, as of {@link asOf}: packages sold by then and still valid then (20261220090100). */
    advanceRemaining: number;
    advancePackages: number;
    /** The same for packages that expired with visits left. */
    expiredUnused: number;
    salesList: VisitPackageSale[];
    uses: VisitPackageUse[];
};

export type RevertedVisitPackageUse = { useId: string; packageId: string; remainingVisits: number; alreadyReverted: boolean };

type Failure = {
    status: 400 | 403 | 404 | 409 | 500;
    error: 'validation' | 'forbidden' | 'not_found' | 'conflict' | 'internal';
    message: string;
    details?: { code: string };
};
type Result<T> = { ok: true; data: T } | ({ ok: false } & Failure);
type RpcError = { code?: string; message?: string } | null;

/** The SQL error as a fixed public message; the database text is logged, never returned. */
export function mapPackageFinanceError(error: RpcError, fallback: string): Failure {
    const message = error?.message ?? '';
    if (message.includes('PACKAGE_REVERT_REASON_REQUIRED')) {
        return { status: 400, error: 'validation', message: serverStaffRu['server.staff.packageRevertReasonRequired'] };
    }
    if (message.includes('PACKAGE_USE_SHIFT_CLOSED')) return { status: 400, error: 'validation', message: serverStaffRu['server.staff.packageUseShiftClosed'] };
    if (message.includes('PACKAGE_USE_NOT_FOUND')) return { status: 404, error: 'not_found', message: serverStaffRu['server.staff.packageUseNotFound'] };
    // S4: the sale of the package was cancelled (refunded with this visit counted): the visit stays.
    if (message.includes('PACKAGE_CANCELLED')) {
        return { status: 409, error: 'conflict', message: serverStaffRu['server.staff.packageCancelledNoRevert'], details: { code: 'PACKAGE_CANCELLED' } };
    }
    // S4: a lock wait ran out (another save, close or cancel holds the shift or the package): retryable.
    if (error?.code === '55P03') {
        return { status: 409, error: 'conflict', message: serverBookingRu['server.booking.packageBusy'], details: { code: 'PACKAGE_BUSY' } };
    }
    if (message.includes('REPORT_SCOPE_OR_RANGE_INVALID')) return { status: 400, error: 'validation', message: serverStaffRu['server.staff.reportPeriodInvalid'] };
    if (error?.code === '42501' || message.includes('FINANCE_FORBIDDEN') || message.includes('REPORT_SCOPE_INVALID')) {
        return { status: 403, error: 'forbidden', message: serverStaffRu['server.staff.packagesFinanceForbidden'] };
    }
    return { status: 500, error: 'internal', message: fallback };
}

export async function readVisitPackageFinance(client: DbRpcClient, scope: {
    bizId: string; actorId: string; dateFrom: string; dateTo: string; branchId?: string | null;
}): Promise<Result<VisitPackageFinance>> {
    const fallback = serverStaffRu['server.staff.packagesFinanceFailed'];
    if (scope.dateTo < scope.dateFrom) return { ok: false, status: 400, error: 'validation', message: serverStaffRu['server.staff.reportPeriodInvalid'] };
    const { data, error } = await client.rpc('read_visit_package_finance', {
        p_biz_id: scope.bizId, p_actor_id: scope.actorId, p_date_from: scope.dateFrom, p_date_to: scope.dateTo,
        p_branch_id: nullableArg(scope.branchId),
    });
    if (error) {
        const failure = mapPackageFinanceError(error, fallback);
        if (failure.status === 500) logError('VisitPackageFinance', 'read_visit_package_finance failed', error);
        return { ok: false, ...failure };
    }
    const report = data as VisitPackageFinance | null;
    if (!report || !report.sales || !Array.isArray(report.salesList) || !Array.isArray(report.uses)) {
        logError('VisitPackageFinance', 'read_visit_package_finance returned an unexpected shape', { type: typeof data });
        return { ok: false, status: 500, error: 'internal', message: fallback };
    }
    return { ok: true, data: report };
}

export async function revertVisitPackageUse(client: DbRpcClient, input: {
    bizId: string; actorId: string; useId: string; reason: string;
}): Promise<Result<RevertedVisitPackageUse>> {
    const fallback = serverStaffRu['server.staff.packageRevertFailed'];
    const { data, error } = await client.rpc('revert_visit_package_use', {
        p_biz_id: input.bizId, p_actor_id: input.actorId, p_use_id: input.useId, p_reason: input.reason,
    });
    if (error) {
        const failure = mapPackageFinanceError(error, fallback);
        if (failure.status === 500) logError('VisitPackageFinance', 'revert_visit_package_use failed', error);
        return { ok: false, ...failure };
    }
    const result = data as RevertedVisitPackageUse | null;
    if (!result || typeof result.useId !== 'string') {
        logError('VisitPackageFinance', 'revert_visit_package_use returned an unexpected shape', { data });
        return { ok: false, status: 500, error: 'internal', message: fallback };
    }
    return { ok: true, data: result };
}

async function invalidQuery(response: Response): Promise<NextResponse> {
    const json = (await response.json()) as { message?: string };
    return createErrorResponse('validation', json.message || 'Validation failed', json, 400);
}

function respond<T>(result: Result<T>): NextResponse {
    if (!result.ok) return createErrorResponse(result.error, result.message, result.details, result.status);
    return createSuccessResponse(result.data);
}

/** GET /api/dashboard/finance/packages?dateFrom&dateTo&branchId: managers of the current business. */
export async function runVisitPackageFinanceHttp(req: Request): Promise<NextResponse> {
    const query = validateQuery(new URL(req.url), visitPackageFinanceQuerySchema);
    if (!query.success) return invalidQuery(query.response);
    return withManagerContext(req, 'VisitPackageFinance', async ({ admin, bizId, userId }) =>
        respond(await readVisitPackageFinance(admin, { bizId, actorId: userId, ...query.data })));
}

/** POST /api/dashboard/visit-packages/uses/[id]/revert: returns a wrongly debited visit to its package. */
export async function runRevertVisitPackageUseHttp(req: Request, context: unknown): Promise<NextResponse> {
    const useId = await getRouteParamUuid(context, 'id');
    const body = await validateRequest(req, revertVisitPackageUseSchema);
    if (!body.success) return body.response;
    return withManagerContext(req, 'VisitPackageRevert', async ({ admin, bizId, userId }) =>
        respond(await revertVisitPackageUse(admin, { bizId, actorId: userId, useId, reason: body.data.reason })));
}
