import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runDeskDayHttp } from '@/lib/reception/ownerHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Asked again every half a minute while the page is open: its budget is kept in memory, not in the shared limiter.
export async function GET(req: Request) {
    return withErrorHandler('ReceptionOwnerDay', () => runDeskDayHttp(req));
}
