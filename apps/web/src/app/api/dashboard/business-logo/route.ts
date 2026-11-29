export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import { createErrorResponse, createSuccessResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { removeBusinessLogo, uploadBusinessLogo, type BusinessLogoResult } from '@/lib/businessLogoService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';

/** The owner (or a super admin) of the current business; the same rule as the public contacts. */
async function ownerContext() {
    const { supabase, userId, bizId } = await getBizContextForManagers();
    const admin = getServiceClient();
    const [{ data: isSuper }, owner] = await Promise.all([
        supabase.rpc('is_super_admin'),
        isBusinessOwner({ admin, userId, bizId }),
    ]);
    return { admin, bizId, allowed: Boolean(isSuper) || owner };
}

function respond(result: BusinessLogoResult) {
    return result.ok
        ? createSuccessResponse(result.data)
        : createErrorResponse(result.error, result.message, undefined, result.status);
}

const forbidden = () => createErrorResponse('forbidden', serverBusinessRu['server.business.onlyOwnerEditsProfile'], undefined, 403);

/** Uploads the salon photo or logo: multipart `file`, JPEG/PNG/WebP, at most 5 MB (package 3). */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessLogo', async () => {
            const { admin, bizId, allowed } = await ownerContext();
            if (!allowed) return forbidden();
            const form = await req.formData().catch(() => null);
            const file = form?.get('file');
            return respond(await uploadBusinessLogo({ admin, bizId, file: file instanceof File ? file : null }));
        }),
        '/api/dashboard/business-logo',
    );
}

/** Removes the salon photo or logo. */
export async function DELETE(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessLogo', async () => {
            const { admin, bizId, allowed } = await ownerContext();
            if (!allowed) return forbidden();
            return respond(await removeBusinessLogo({ admin, bizId }));
        }),
        '/api/dashboard/business-logo',
    );
}
