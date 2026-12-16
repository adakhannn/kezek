import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { createSuccessResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { getRouteParamRequired } from '@/lib/routeParams';
import { changeSection } from '@/lib/sections/sectionsHttpService';
import { getServiceClient } from '@/lib/supabaseService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Support switches a section for the owner, from the business card of the admin panel (docs/BUSINESS_SECTIONS.md). */
export async function POST(req: Request, context: unknown) {
    return withErrorHandler('AdminBusinessSections', async () => {
        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;
        const bizId = await getRouteParamRequired(context, 'id');
        const refused = await changeSection(getServiceClient(), bizId, access.user.id, await req.json().catch(() => undefined));
        return refused ?? createSuccessResponse();
    });
}
