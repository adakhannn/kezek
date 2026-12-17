import { runAdministratorConfirmHttp } from '@/lib/administrator/deskHttp';
import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('AdministratorConfirm', () => runAdministratorConfirmHttp(req, context)), '/api/administrator/bookings/[id]/confirm');
}
