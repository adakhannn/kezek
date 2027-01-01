import { createSuccessResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { getStaffContextForRequest } from '@/lib/authBiz';
import { masterQrForApp } from '@/lib/masterQr';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The master's own «Показать QR», for the mobile app; contract in docs/api/STAFF_AND_FINANCE.md. */
export async function GET(req: Request) {
    return withRateLimit(req, RateLimitConfigs.read, () => withErrorHandler('StaffQr', async () => {
        const staff = await getStaffContextForRequest(req, 'StaffQr');
        return createSuccessResponse({ qr: await masterQrForApp(staff.bizId, staff.staffId) });
    }), '/api/staff/qr');
}
