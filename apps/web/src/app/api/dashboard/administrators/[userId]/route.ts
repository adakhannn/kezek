import { runAdministratorChangeHttp, runAdministratorRemoveHttp } from '@/lib/administrator/team';
import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('AdministratorChange', () => runAdministratorChangeHttp(req, context)), '/api/dashboard/administrators/[userId]');
}

export async function DELETE(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('AdministratorRemove', () => runAdministratorRemoveHttp(context)), '/api/dashboard/administrators/[userId]');
}
