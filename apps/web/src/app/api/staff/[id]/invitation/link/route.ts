import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runStaffLinkCreateHttp } from '@/lib/staffInvitationLink';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('StaffLinkCreate', () => runStaffLinkCreateHttp(context)), '/api/staff/[id]/invitation/link');
}
