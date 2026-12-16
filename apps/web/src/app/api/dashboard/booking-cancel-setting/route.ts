export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBookingCancelSettingReadHttp, runBookingCancelSettingWriteHttp } from '@/lib/bookingCancelSettingHttpService';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

/** «Кто может отменять записи клиентов»: managers read it, the owner changes it (docs/BOOKING_CANCELLATION.md). */
export async function GET(req: Request) {
    return withErrorHandler('BookingCancelSetting', async () => runBookingCancelSettingReadHttp(req));
}

export async function PUT(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('BookingCancelSetting', async () => runBookingCancelSettingWriteHttp(req)),
    '/api/dashboard/booking-cancel-setting');
}
