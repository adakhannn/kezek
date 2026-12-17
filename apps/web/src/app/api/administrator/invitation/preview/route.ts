import { runInvitationPreviewHttp } from '@/lib/administrator/team';
import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('AdministratorInvitationPreview', () => runInvitationPreviewHttp(req)), '/api/administrator/invitation/preview');
}
