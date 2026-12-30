export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runSessionRenewalHttp } from '@/lib/sessionRenewalHttpService';

/**
 * POST /api/auth/renew
 * Renews the session of this browser when it has run out, and writes its cookies.
 */
export async function POST() {
    return withErrorHandler('AuthRenew', async () => runSessionRenewalHttp());
}
