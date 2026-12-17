export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runBookingsToDecideHttp } from '@/lib/scheduling/bookingsToDecide';

/** «Нужно решить»: bookings left on days their master does not work, of the branches the caller manages. */
export async function GET(req: Request) {
    return withErrorHandler('BookingsToDecide', async () => runBookingsToDecideHttp(req));
}
