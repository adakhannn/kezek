import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getStaffContextForRequest } from '@/lib/authBiz';
import { checkVerifiedPrincipalRateLimit, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { runStaffAvatarUpload } from '@/lib/staffAvatarUploadService';
import { getServiceClient } from '@/lib/supabaseService';

/** Per signed-in user (and business): 10 photos in 10 minutes; the business as a whole gets 60x. */
export const STAFF_AVATAR_UPLOAD_LIMIT = { maxRequests: 10, windowMs: 10 * 60 * 1000 } as const;

export async function runStaffAvatarUploadHttp(req: Request): Promise<NextResponse> {
    // Cookie session (website) or Bearer token (mobile app); X-Kezek-Staff-Id names the card.
    const { staffId, bizId, userId } = await getStaffContextForRequest(req, 'StaffAvatarUpload');

    const limit = await checkVerifiedPrincipalRateLimit(req, '/api/staff/avatar/upload',
        { userId, bizId }, STAFF_AVATAR_UPLOAD_LIMIT);
    if (!limit.success) return rateLimitDeniedResponse(limit);

    const formData = await req.formData().catch(() => null);
    const entry = formData?.get('file');
    const file = entry instanceof File ? entry : null;

    const admin = getServiceClient();
    const result = await runStaffAvatarUpload({
        admin,
        staffId,
        bizId,
        file,
    });

    if (!result.ok) {
        return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse(result.data);
}
