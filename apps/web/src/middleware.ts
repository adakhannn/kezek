import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { opensAnew, recallViewer } from '@/lib/heldSession';
import { cookiesOfThePersonTaken, mendedCookies } from '@/lib/keptCookies';
import { applyLocaleToRequest, localeFromQuery, rememberLocale } from '@/lib/localeQueryParam';
import { logError } from '@/lib/log';
import { RENEWAL_LEFT_HEADER, isRenewalDue, renewSession, type CookieChange } from '@/lib/sessionRenewal';
import { isSupabaseAuthCookie } from '@/lib/supabaseAuthRecovery';
import { databaseAnswers } from '@/lib/uptimeDatabase';
import { SIGN_OUT_PAGE, VIEWER_COOKIE } from '@/lib/viewerMemory';

function isAndroidUserAgent(userAgent: string | null) {
    return Boolean(userAgent && /Android/i.test(userAgent));
}

function toAndroidIntentUrl(deepLink: string) {
    try {
        const parsed = new URL(deepLink);
        if (parsed.protocol !== 'kezek:') {
            return null;
        }

        const path = `${parsed.host}${parsed.pathname}`;
        const query = parsed.search || '';
        const hash = parsed.hash || '';
        return `intent://${path}${query}${hash}#Intent;scheme=kezek;package=kg.kezek.app;end`;
    } catch {
        return null;
    }
}

/** The same values as next.config.ts securityHeaders (docs/SECURITY_HEADERS.md). */
function applySecurityHeaders(response: NextResponse) {
    response.headers.set('X-DNS-Prefetch-Control', 'on');
    response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    response.headers.set('X-Frame-Options', 'DENY');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('X-XSS-Protection', '0');
    response.headers.set('Referrer-Policy', 'origin-when-cross-origin');
    response.headers.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(self)');
    return response;
}

function tellPage(req: NextRequest, changes: CookieChange[]) {
    for (const { name, value } of changes) {
        if (value) req.cookies.set(name, value);
        else req.cookies.delete(name);
    }
}

function tellBrowser(response: NextResponse, changes: CookieChange[]) {
    for (const { name, value, options } of changes) response.cookies.set(name, value, options);
    return response;
}

/** The page is on. What has changed in the session goes both to the page and to the browser. */
function openPage(req: NextRequest, changes: CookieChange[] = []) {
    tellPage(req, changes);
    return applySecurityHeaders(tellBrowser(NextResponse.next({ request: req }), changes));
}

/**
 * A page opened anew by somebody whom this browser remembers begins with what it remembers (lib/viewerAtHand). Renewing the session first held it up
 * for 0,3 to 0,9 s on the first visit after an hour, and most visits are the first after an hour (W-007). So the page is let through: it renews the
 * session for its own questions, and its first words send the browser for the new cookies (/api/auth/renew).
 */
async function beginsFromMemory(req: NextRequest): Promise<boolean> {
    if (req.method !== 'GET' || !opensAnew(req.headers)) return false;
    const recalled = await recallViewer((name) => req.cookies.get(name)?.value);
    if (recalled && isRenewalDue(recalled.expiresAt)) req.headers.set(RENEWAL_LEFT_HEADER, '1');
    return Boolean(recalled);
}

/** What the browser is told with the answer to a page opened anew, and the page knows already. */
function cookiesBeforePage(req: NextRequest): CookieChange[] {
    // The person is forgotten here and not by the page: its script does not see the copies, and its question to the server may be answered too late or
    // never. The next page would then give the visit and «Кому» of the one who has left to whoever opens it.
    if (req.nextUrl.pathname === SIGN_OUT_PAGE) return cookiesOfThePersonTaken();
    // What an iPhone has forgotten since the last visit comes back before the page is drawn (B-118).
    return mendedCookies((name) => req.cookies.get(name)?.value, req.nextUrl.protocol === 'https:');
}

export async function middleware(req: NextRequest) {
    // Only Sentry Uptime comes here with this address (config.matcher): 503 when the database does not answer, else the page /uptime.
    if (req.nextUrl.pathname === '/api/health' && !(await databaseAnswers())) {
        logError('Uptime', 'the database does not answer', null);
        return NextResponse.json({ ok: false, error: 'database' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    // ?lang=ky (the mobile app's map) renders this page in that language and keeps it for the next.
    const queryLocale = localeFromQuery(req);
    if (queryLocale) applyLocaleToRequest(req, queryLocale);
    const changes = opensAnew(req.headers) ? cookiesBeforePage(req) : [];
    tellPage(req, changes);
    // The pages of signing in and out wait for the truth: the session is about to change there, and what is remembered would be drawn over it.
    if (req.nextUrl.pathname.startsWith('/auth/')) req.cookies.delete(VIEWER_COOKIE);
    const response = tellBrowser(await handleRequest(req), changes);
    return queryLocale ? rememberLocale(response, queryLocale) : response;
}

async function handleRequest(req: NextRequest) {
    const pathname = req.nextUrl.pathname;
    const userAgent = req.headers.get('user-agent');

    if (pathname === '/auth/callback-mobile' && isAndroidUserAgent(userAgent)) {
        const redirectParam = req.nextUrl.searchParams.get('redirect');
        if (redirectParam && redirectParam.startsWith('kezek://')) {
            const deepLink = new URL(redirectParam);
            const passthroughParams = ['exchange_code', 'code', 'access_token', 'refresh_token', 'type'];
            for (const key of passthroughParams) {
                const value = req.nextUrl.searchParams.get(key);
                if (value) {
                    deepLink.searchParams.set(key, value);
                }
            }

            const intentUrl = toAndroidIntentUrl(deepLink.toString());
            if (intentUrl) {
                return NextResponse.redirect(intentUrl, 302);
            }
        }
    }

    if (
        pathname.startsWith('/_next') ||
        pathname.startsWith('/api') ||
        // The Supabase proxy (R25-31): a session refresh per proxied call would double the auth traffic.
        pathname.startsWith('/sb/') ||
        pathname.startsWith('/auth/post-signup') ||
        pathname.startsWith('/auth/sign-in') ||
        pathname.startsWith('/auth/whatsapp') ||
        pathname.startsWith('/auth/callback') ||
        pathname.startsWith('/auth/handoff') ||
        pathname.startsWith('/auth/verify')
    ) {
        // The request is passed on, so a ?lang= set above reaches these pages too.
        return NextResponse.next({ request: req });
    }

    const held = req.cookies.getAll();
    // A visitor without a session has nothing to renew: no Supabase client, no Auth call (Vercel CPU, audit A2).
    if (!held.some(({ name }) => isSupabaseAuthCookie(name)) || await beginsFromMemory(req)) return openPage(req);

    try {
        // Only renews a session that has run out: a page cannot write cookies. One that was ended on another device is noticed when the page asks who
        // this is, and the browser forgets it on the sign-in page.
        return openPage(req, await renewSession(held));
    } catch (error) {
        const { logWarn } = await import('@/lib/log');
        logWarn('middleware', 'Supabase runtime configuration is invalid', error);
        return openPage(req);
    }
}

export const config = {
    matcher: [
        /*
         * Match all request paths except for the ones starting with:
         * - _next/static (static files)
         * - _next/image (image optimization files)
         * - favicon.ico (favicon file)
         * - api, sb (API routes and the Supabase proxy: they return early anyway, and every match is a
         *   paid middleware run on Vercel — audit A2)
         * - admin/api/analytics/track (the visit beacon of every page: it needs no session refresh)
         * - robots.txt, sitemap.xml, manifest.webmanifest and static files
         */
        '/((?!_next/static|_next/image|api/|admin/api/analytics/track$|sb/|favicon.ico|robots.txt|sitemap.xml|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|txt|xml|js|mjs|css|map|pdf)$).*)',
        // Sentry Uptime (app/uptime/page.tsx) passes through here too: it is asked whether the database answers, and this function stays started:
        // its start added about a second to the first page after a pause. handleRequest returns early for /api.
        { source: '/api/health', has: [{ type: 'header', key: 'user-agent', value: 'SentryUptimeBot/.*' }] },
    ],
};
