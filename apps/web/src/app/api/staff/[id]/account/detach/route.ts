import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runStaffAccountDetachHttp } from '@/lib/staffAccount';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('StaffAccountDetach', () => runStaffAccountDetachHttp(context)), '/api/staff/[id]/account/detach');
}
