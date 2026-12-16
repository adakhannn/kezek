export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runCancelRequestListHttp } from '@/lib/bookingCancelRequestHttpService';

/** The open «Не смогу принять» requests of a business the caller may see. */
export async function GET(req: Request) {
    return withErrorHandler('BookingCancelRequests', async () => runCancelRequestListHttp(req));
}
