import { runAdministratorInvitationCancelHttp } from '@/lib/administrator/team';
import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () => withErrorHandler('AdministratorInvitationCancel', () => runAdministratorInvitationCancelHttp(context)), '/api/dashboard/administrators/invitations/[id]');
}
