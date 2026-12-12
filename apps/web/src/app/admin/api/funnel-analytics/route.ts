import { z } from 'zod';

import { serverAdminRu } from '@/app/_components/i18n/dictionaries/serverAdmin.ru';
import { readAdminFunnelReport } from '@/lib/adminFunnelReportService';
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import { addDaysToDateString, todayDateString } from '@/lib/time';
import { validateQuery } from '@/lib/validation/apiValidation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PLATFORM_TZ = 'Asia/Bishkek';
const DEFAULT_DAYS = 30;
const MAX_DAYS = 366;

const calendarDate = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
    .refine((value) => new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value, 'Not a calendar date');

const analyticsQuerySchema = z.object({
    bizId: z.string().uuid().optional(),
    startDate: calendarDate.optional(),
    endDate: calendarDate.optional(),
    source: z.enum(['public', 'quickdesk']).optional(),
});

const daysBetween = (from: string, to: string) =>
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * GET /admin/api/funnel-analytics
 * The booking funnel (funnel_events) aggregated in SQL; Bishkek days, last 30 days by default. Super admin only.
 */
export async function GET(req: Request) {
    return withErrorHandler('FunnelAnalytics', async () => {
        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;

        const queryValidation = validateQuery(new URL(req.url), analyticsQuerySchema);
        if (!queryValidation.success) return queryValidation.response;
        const { bizId, startDate, endDate, source } = queryValidation.data;

        const end = endDate ?? todayDateString(PLATFORM_TZ);
        const start = startDate ?? addDaysToDateString(end, -(DEFAULT_DAYS - 1), PLATFORM_TZ);
        if (start > end) {
            return createErrorResponse('validation', serverAdminRu['server.admin.dateRangeInverted'], undefined, 400);
        }
        if (daysBetween(start, end) + 1 > MAX_DAYS) {
            return createErrorResponse('validation', serverAdminRu['server.admin.periodTooLong'], undefined, 400);
        }

        const result = await readAdminFunnelReport(getServiceClient(), { startDate: start, endDate: end, bizId, source });
        if (!result.ok) {
            logError('FunnelAnalyticsAPI', 'admin_funnel_report failed', result.error);
            return createErrorResponse('internal', serverAdminRu['server.admin.funnelReportFailed'], undefined, 500);
        }
        return createSuccessResponse(result.data);
    });
}
