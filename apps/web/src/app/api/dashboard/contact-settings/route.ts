export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { createErrorResponse, createSuccessResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { updateBusinessContactSettings } from '@/lib/businessContactSettingsService';
import { runBusinessSettingsReadHttp } from '@/lib/dashboardCatalogReadHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';
import { validateRequest } from '@/lib/validation/apiValidation';
import { businessSettingsPatchSchema } from '@/lib/validation/businessUpdateSchemas';

/** The settings form's current values (the mobile app; the website page reads them itself). */
export async function GET() {
    return withErrorHandler('BusinessContactSettings', async () => runBusinessSettingsReadHttp());
}

export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BusinessContactSettings', async () => {
            const { supabase, userId, bizId } = await getBizContextForManagers();
            const mismatch = businessMismatchResponse(req, bizId);
            if (mismatch) return mismatch;
            const admin = getServiceClient();
            const [{ data: isSuper }, owner] = await Promise.all([
                supabase.rpc('is_super_admin'),
                isBusinessOwner({ admin, userId, bizId }),
            ]);

            if (!isSuper && !owner) {
                return createErrorResponse(
                    'forbidden',
                    'Только владелец бизнеса может изменять публичные контакты',
                    undefined,
                    403,
                );
            }

            const validation = await validateRequest(req, businessSettingsPatchSchema);
            if (!validation.success) return validation.response;
            const result = await updateBusinessContactSettings({
                admin,
                bizId,
                input: validation.data,
            });

            if (!result.ok) {
                return createErrorResponse(
                    result.error,
                    result.message,
                    'field' in result ? { field: result.field } : undefined,
                    result.status,
                );
            }

            return createSuccessResponse(result.data);
        }),
        "/api/dashboard/contact-settings",
    );
}
