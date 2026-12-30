export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runKeepCookiesHttp } from '@/lib/keepCookiesHttpService';

/**
 * POST /api/keep-cookies
 * Lays a copy of the server beside each cookie that the pages have written: language, «Кому», a guest's bookings, the memory of the header.
 */
export async function POST(request: Request) {
    return withErrorHandler('KeepCookies', async () => runKeepCookiesHttp(request));
}
