import type { NextResponse } from 'next/server';

import { serverReportsRu } from '@/app/_components/i18n/dictionaries/serverReports.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { readPlanAccess } from '@/lib/billing/planAccess';
import { readFinanceReportToday } from '@/lib/finance/reportSnapshot';
import { logError } from '@/lib/log';
import { lockedReportSections, readBusinessReports, type ReportsLocale } from '@/lib/reports/reportsService';
import { requestLocale } from '@/lib/serverMessages';
import { validateQuery } from '@/lib/validation/apiValidation';
import { reportsQuerySchema } from '@/lib/validation/schemas';
import { withManagerContext } from '@/lib/withManagerContext';

/** Default period: the last 30 days including the business's today. */
export const DEFAULT_REPORT_DAYS = 30;
/** Longest period, inclusive (the SQL refuses more). */
export const MAX_REPORT_DAYS = 366;

/** A YYYY-MM-DD label moved by whole days, as a calendar date (no time zone involved). */
export function shiftDate(date: string, days: number): string {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

/** Inclusive number of days between two YYYY-MM-DD labels. */
export function periodDays(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
}

/** GET /api/dashboard/reports: owner, admin or manager of the current business (cookie or the app's Bearer token). */
export async function runReportsHttp(req: Request): Promise<NextResponse> {
    return withManagerContext(req, 'BusinessReports', async ({ admin, bizId, userId }) => {
        const query = validateQuery(new URL(req.url), reportsQuerySchema);
        if (!query.success) {
            const json = (await query.response.json()) as { message?: string };
            return createErrorResponse('validation', json.message || 'Validation failed', json, 400);
        }
        const { from: fromParam, to: toParam, branchId, staffId, locale } = query.data;

        let to = toParam;
        if (!to) {
            try { to = await readFinanceReportToday(admin, bizId); }
            catch (error) {
                logError('BusinessReports', 'Failed to read the business calendar', error);
                return createErrorResponse('internal', serverReportsRu['server.reports.failed'], undefined, 500);
            }
        }
        const from = fromParam ?? shiftDate(to, -(DEFAULT_REPORT_DAYS - 1));
        const days = periodDays(from, to);
        if (days < 1 || days > MAX_REPORT_DAYS) {
            return createErrorResponse('validation', serverReportsRu['server.reports.rangeInvalid'], undefined, 400);
        }

        // Fail open: plan access that cannot be read is logged by readPlanAccess and locks nothing (pre-launch behaviour).
        const locked = lockedReportSections(await readPlanAccess(admin, bizId));
        const result = await readBusinessReports(admin, {
            bizId, actorId: userId, from, to, branchId, staffId,
            locale: (locale ?? await requestLocale()) as ReportsLocale, locked,
        });
        if (!result.ok) return createErrorResponse(result.error, result.message, undefined, result.status);
        return createSuccessResponse(result.data);
    });
}
