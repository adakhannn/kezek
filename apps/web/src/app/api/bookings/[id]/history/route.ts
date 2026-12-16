export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBookingHistoryHttp } from '@/lib/bookingHistoryHttpService';

export async function GET(req: Request, context: unknown) {
    return withErrorHandler('BookingHistory', async () => runBookingHistoryHttp(req, context));
}
