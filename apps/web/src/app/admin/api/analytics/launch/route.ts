import { z } from 'zod';

import { serverAdminRu } from '@/app/_components/i18n/dictionaries/serverAdmin.ru';
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { readAdminLaunchReport } from '@/lib/adminLaunchReportService';
import { createErrorResponse, createSuccessResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import { validateQuery } from '@/lib/validation/apiValidation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const querySchema = z.object({
    days: z.enum(['7', '30']).optional().default('7'),
});

/**
 * GET /admin/api/analytics/launch?days=7|30
 * The «Запуск» report of the whole platform (live SQL, Bishkek days). Super admin only.
 */
export async function GET(req: Request) {
    return withErrorHandler('AdminLaunchReport', async () => {
        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;

        const query = validateQuery(new URL(req.url), querySchema);
        if (!query.success) return query.response;

        const result = await readAdminLaunchReport(getServiceClient(), Number(query.data.days) as 7 | 30);
        if (!result.ok) {
            logError('AdminLaunchReport', 'admin_launch_report failed', result.error);
            return createErrorResponse('internal', serverAdminRu['server.admin.launchReportFailed'], undefined, 500);
        }
        return createSuccessResponse(result.data);
    });
}
