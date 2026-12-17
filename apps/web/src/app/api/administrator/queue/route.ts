import { runAdministratorQueueAddHttp, runAdministratorQueueHttp } from '@/lib/administrator/deskHttp';
import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    return withErrorHandler('AdministratorQueue', () => runAdministratorQueueHttp(req));
}

export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('AdministratorQueueAdd', () => runAdministratorQueueAddHttp(req)), '/api/administrator/queue');
}
