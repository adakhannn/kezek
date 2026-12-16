export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import { createErrorResponse, createSuccessResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { removeBusinessCover, uploadBusinessCover, type BusinessCoverResult } from '@/lib/businessCoverService';
import { checkVerifiedPrincipalRateLimit, rateLimitDeniedResponse, RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';

/** The owner (or a super admin) of the current business: the same rule as the logo and the description. */
async function ownerContext(req: Request) {
    const { supabase, userId, bizId } = await getBizContextForManagers();
    // The page may belong to another business than the current one (another tab switched it): nothing is changed then.
    const mismatch = businessMismatchResponse(req, bizId);
    const admin = getServiceClient();
    const [{ data: isSuper }, owner] = await Promise.all([
        supabase.rpc('is_super_admin'),
        isBusinessOwner({ admin, userId, bizId }),
    ]);
    return { admin, bizId, userId, mismatch, allowed: Boolean(isSuper) || owner };
}

function respond(result: BusinessCoverResult) {
    return result.ok
        ? createSuccessResponse(result.data)
        : createErrorResponse(result.error, result.message, undefined, result.status);
}

/** Per owner (and business): 10 uploads or removals in 10 minutes; the shared address gets the ingress budget. */
const COVER_PRINCIPAL_LIMIT = { maxRequests: 10, windowMs: 10 * 60 * 1000 };

const forbidden = () => createErrorResponse('forbidden', serverBusinessRu['server.business.onlyOwnerEditsProfile'], undefined, 403);

/** Uploads the salon cover: multipart `file`, JPEG/PNG/WebP, at most 5 MB, at least 640 × 360. */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.authenticatedIngress, () =>
        withErrorHandler('BusinessCover', async () => {
            const { admin, bizId, userId, mismatch, allowed } = await ownerContext(req);
            if (mismatch) return mismatch;
            if (!allowed) return forbidden();
            const limit = await checkVerifiedPrincipalRateLimit(req, '/api/dashboard/business-cover', { userId, bizId }, COVER_PRINCIPAL_LIMIT);
            if (!limit.success) return rateLimitDeniedResponse(limit);
            const form = await req.formData().catch(() => null);
            const file = form?.get('file');
            return respond(await uploadBusinessCover({ admin, bizId, file: file instanceof File ? file : null }));
        }),
        '/api/dashboard/business-cover',
    );
}

/** Removes the salon cover. */
export async function DELETE(req: Request) {
    return withRateLimit(req, RateLimitConfigs.authenticatedIngress, () =>
        withErrorHandler('BusinessCover', async () => {
            const { admin, bizId, userId, mismatch, allowed } = await ownerContext(req);
            if (mismatch) return mismatch;
            if (!allowed) return forbidden();
            const limit = await checkVerifiedPrincipalRateLimit(req, '/api/dashboard/business-cover', { userId, bizId }, COVER_PRINCIPAL_LIMIT);
            if (!limit.success) return rateLimitDeniedResponse(limit);
            return respond(await removeBusinessCover({ admin, bizId }));
        }),
        '/api/dashboard/business-cover',
    );
}
