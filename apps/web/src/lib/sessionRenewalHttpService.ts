import { DEFAULT_COOKIE_OPTIONS } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { renewSession } from '@/lib/sessionRenewal';
import { isSessionCookie } from '@/lib/supabaseAuthRecovery';

/**
 * Renews the session of this browser when it has run out, as the middleware does before a page: for the pages that did not wait for it. One that is
 * still good was opened or renewed by the page itself: it is written once more as it is, or an iPhone would forget it in a week (lib/lastingCookies).
 * It answers the same to everybody: only the cookies tell.
 */
export async function runSessionRenewalHttp(): Promise<NextResponse> {
    const held = (await cookies()).getAll();
    const renewed = await renewSession(held);
    const changes = renewed.length > 0 ? renewed : held.filter(({ name }) => isSessionCookie(name)).map(({ name, value }) => ({ name, value, options: DEFAULT_COOKIE_OPTIONS }));
    const response = new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    for (const { name, value, options } of changes) response.cookies.set(name, value, options);
    return response;
}
