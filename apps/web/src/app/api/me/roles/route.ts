import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runMyRolesHttp } from '@/lib/myRolesHttpService';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The roles that decide the app's tabs, in one request (audit M8). */
export async function GET(req: Request) {
    return withErrorHandler('MyRoles', async () => runMyRolesHttp(req));
}
