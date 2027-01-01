import { NextResponse } from 'next/server';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { readFinanceReportToday } from '@/lib/finance/reportSnapshot';
import { logError } from '@/lib/log';
import { nullableArg, type DbRpcClient } from '@/lib/supabaseTypes';
import { validateQuery } from '@/lib/validation/apiValidation';
import { cashReportQuerySchema, shiftLinesQuerySchema } from '@/lib/validation/schemas';
import { withManagerContext } from '@/lib/withManagerContext';

/**
 * One branch of the daily cash report (read_daily_cash_report, 20261216090100; payouts 20261218090000;
 * package sales 20261219090000; review fixes 20261220090100). A line's service goes to its method (a
 * package line's service to packageAmount); consumables of cash and package lines are cash; a tip has the
 * method of its line (a package line's tip is cash).
 */
export type CashReportBranch = {
    /** null: the «Без филиала» entry (noBranch) — money with neither a shift nor a staff branch. */
    branchId: string | null; branchName: string | null; noBranch?: boolean;
    /** cash: service of cash lines + consumables of cash and package lines. card / transfer include their tips. */
    cash: number; card: number; transfer: number; nonCash: number;
    packageAmount: number; packageVisits: number;
    /** All tips; tipsCash were handed to the masters on the spot (not in the register), tipsNonCash arrived in the account. */
    tips: number; tipsCash?: number; tipsNonCash?: number;
    /** Payouts and advances paid to masters in cash from the register (staff_payouts, method cash). */
    cashPayouts: number;
    /** Cash corrections of the day (signed), shown apart and not in expectedCash. */
    cashCorrections?: number;
    /** Packages sold that day in the branch (all methods) and the cash part of it. */
    packageSales: number;
    packageSalesCash: number;
    /** Refunds of package sales cancelled that day (D2, 20261227090100), all methods and the cash part. */
    packageRefunds?: number;
    packageRefundsCash?: number;
    /** The part of the day's lines paid with gift certificates: in none of the methods above (20261231930000). */
    certificateAmount?: number;
    /** Gift certificates sold that day whose money this branch took, and refunds of them: all methods and the cash part. */
    certificateSales?: number; certificateSalesCash?: number;
    certificateRefunds?: number; certificateRefundsCash?: number;
    /** cash + packageSalesCash + certificateSalesCash - both refunds in cash - cashPayouts: what should be in the register at the end of the day. */
    expectedCash: number;
    linesCount: number; shiftsCount: number; openShifts: number;
};
export type CashReport = {
    date: string;
    branches: CashReportBranch[];
    /** Package sales of the day recorded without a branch (only when no branch filter is set). */
    unassignedPackageSales?: { total: number; cash: number; count: number };
};

/** One shift line of export_shift_lines (20261216090100). */
export type ShiftLineExportRow = {
    shiftDate: string; branchName: string; staffName: string; shiftStatus: 'open' | 'closed'; autoClosed: boolean;
    clientName: string | null; serviceName: string | null;
    serviceAmount: number; discountAmount: number; consumablesAmount: number; tipAmount: number;
    /** The part of the line a gift certificate paid. */
    certificateAmount?: number;
    paymentMethod: 'cash' | 'card' | 'transfer' | 'package'; percentMaster: number | null;
    bookingId: string | null; createdAt: string;
};

type RpcError = { code?: string; message?: string } | null;

type Failure = { status: 400 | 403 | 500; error: 'validation' | 'forbidden' | 'internal'; message: string };

/**
 * The SQL errors of both reports, as a fixed public message. The raw database text is logged, never
 * returned (FINANCE_RULES: no DB error text in answers).
 */
function mapReportError(error: RpcError, fallback: string, forbidden: string): Failure {
    const message = error?.message ?? '';
    if (message.includes('REPORT_TOO_LARGE')) return { status: 400, error: 'validation', message: serverStaffRu['server.staff.exportTooLarge'] };
    if (message.includes('REPORT_SCOPE_OR_RANGE_INVALID')) return { status: 400, error: 'validation', message: serverStaffRu['server.staff.reportPeriodInvalid'] };
    if (error?.code === '42501' || message.includes('FINANCE_FORBIDDEN') || message.includes('REPORT_SCOPE_INVALID')) {
        return { status: 403, error: 'forbidden', message: forbidden };
    }
    return { status: 500, error: 'internal', message: fallback };
}

async function invalidQuery(response: Response): Promise<NextResponse> {
    const json = (await response.json()) as { message?: string };
    return createErrorResponse('validation', json.message || 'Validation failed', json, 400);
}

export async function readDailyCashReport(client: DbRpcClient, scope: {
    bizId: string; actorId: string; date: string; branchId?: string | null;
}): Promise<{ ok: true; data: CashReport } | ({ ok: false } & Failure)> {
    const { data, error } = await client.rpc('read_daily_cash_report', {
        p_biz_id: scope.bizId, p_actor_id: scope.actorId, p_date: scope.date, p_branch_id: nullableArg(scope.branchId),
    });
    if (error) {
        const failure = mapReportError(error, serverStaffRu['server.staff.cashReportFailed'], serverStaffRu['server.staff.cashReportFailed']);
        if (failure.status === 500) logError('FinanceCashReport', 'read_daily_cash_report failed', error);
        return { ok: false, ...failure };
    }
    const report = data as CashReport | null;
    if (!report || !Array.isArray(report.branches)) {
        logError('FinanceCashReport', 'read_daily_cash_report returned an unexpected shape', { type: typeof data });
        return { ok: false, status: 500, error: 'internal', message: serverStaffRu['server.staff.cashReportFailed'] };
    }
    return { ok: true, data: report };
}

export async function exportShiftLines(client: DbRpcClient, scope: {
    bizId: string; actorId: string; dateFrom: string; dateTo: string; branchId?: string | null;
}): Promise<{ ok: true; data: ShiftLineExportRow[] } | ({ ok: false } & Failure)> {
    if (scope.dateTo < scope.dateFrom) {
        return { ok: false, status: 400, error: 'validation', message: serverStaffRu['server.staff.reportPeriodInvalid'] };
    }
    const { data, error } = await client.rpc('export_shift_lines', {
        p_biz_id: scope.bizId, p_actor_id: scope.actorId, p_date_from: scope.dateFrom, p_date_to: scope.dateTo,
        p_branch_id: nullableArg(scope.branchId),
    });
    if (error) {
        const failure = mapReportError(error, serverStaffRu['server.staff.exportFailed'], serverStaffRu['server.staff.exportOwnerOnly']);
        if (failure.status === 500) logError('FinanceShiftLines', 'export_shift_lines failed', error);
        return { ok: false, ...failure };
    }
    if (!Array.isArray(data)) {
        logError('FinanceShiftLines', 'export_shift_lines returned an unexpected shape', { type: typeof data });
        return { ok: false, status: 500, error: 'internal', message: serverStaffRu['server.staff.exportFailed'] };
    }
    return { ok: true, data: data as ShiftLineExportRow[] };
}

/** GET /api/dashboard/finance/cash-report: managers of the current business. */
export async function runCashReportHttp(req: Request): Promise<NextResponse> {
    return withManagerContext(req, 'FinanceCashReport', async ({ admin, bizId, userId }) => {
        const query = validateQuery(new URL(req.url), cashReportQuerySchema);
        if (!query.success) return invalidQuery(query.response);
        let date = query.data.date;
        if (!date) {
            try { date = await readFinanceReportToday(admin, bizId); }
            catch (error) {
                logError('FinanceCashReport', 'Failed to read the finance report calendar', error);
                return createErrorResponse('internal', serverStaffRu['server.staff.cashReportFailed'], undefined, 500);
            }
        }
        const result = await readDailyCashReport(admin, { bizId, actorId: userId, date, branchId: query.data.branchId });
        if (!result.ok) return createErrorResponse(result.error, result.message, undefined, result.status);
        return createSuccessResponse(result.data);
    });
}

/** GET /api/dashboard/finance/lines: the business owner only (the SQL function checks it). */
export async function runShiftLinesHttp(req: Request): Promise<NextResponse> {
    return withManagerContext(req, 'FinanceShiftLines', async ({ admin, bizId, userId }) => {
        const query = validateQuery(new URL(req.url), shiftLinesQuerySchema);
        if (!query.success) return invalidQuery(query.response);
        const result = await exportShiftLines(admin, {
            bizId, actorId: userId, dateFrom: query.data.dateFrom, dateTo: query.data.dateTo, branchId: query.data.branchId,
        });
        if (!result.ok) return createErrorResponse(result.error, result.message, undefined, result.status);
        return createSuccessResponse({ dateFrom: query.data.dateFrom, dateTo: query.data.dateTo, lines: result.data });
    });
}
