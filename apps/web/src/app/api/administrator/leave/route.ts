import { runAdministratorLeaveHttp } from '@/lib/administrator/team';
import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('AdministratorLeave', () => runAdministratorLeaveHttp(req)), '/api/administrator/leave');
}
