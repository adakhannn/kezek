// apps/web/src/app/api/staff/avatar/upload/route.ts
import { withErrorHandler } from '@/lib/apiErrorHandler';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { runStaffAvatarUploadHttp } from '@/lib/staffAvatarUploadHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: Request) {
    // Shared-address backstop; the per-user budget is charged after the staff context check.
    return withRateLimit(req, RateLimitConfigs.authenticatedIngress, () =>
        withErrorHandler('StaffAvatarUpload', async () => runStaffAvatarUploadHttp(req)),
        '/api/staff/avatar/upload',
    );
}

