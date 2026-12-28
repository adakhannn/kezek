import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import { getSupabaseAnonKey, getSupabaseUrl } from '@/lib/env';
import { applyLocaleToRequest, localeFromQuery, rememberLocale } from '@/lib/localeQueryParam';
import { isInvalidRefreshTokenError, isSupabaseAuthCookie } from '@/lib/supabaseAuthRecovery';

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

function clearInvalidSupabaseSession(req: NextRequest) {
    const staleCookieNames = req.cookies
        .getAll()
        .map(({ name }) => name)
        .filter(isSupabaseAuthCookie);

    staleCookieNames.forEach((name) => req.cookies.delete(name));

    const response = NextResponse.next({ request: req });
    staleCookieNames.forEach((name) => {
        response.cookies.set({ name, value: '', path: '/', maxAge: 0 });
    });
    return response;
}

export async function middleware(req: NextRequest) {
    // ?lang=ky (the mobile app's map) renders this page in that language and keeps it for the next.
    const queryLocale = localeFromQuery(req);
    if (!queryLocale) return handleRequest(req);
    applyLocaleToRequest(req, queryLocale);
    return rememberLocale(await handleRequest(req), queryLocale);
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

    let response = NextResponse.next({ request: req });

    // A visitor without a session has nothing to refresh: no Supabase client, no Auth call (Vercel CPU, audit A2).
    if (!req.cookies.getAll().some(({ name }) => isSupabaseAuthCookie(name))) {
        return applySecurityHeaders(response);
    }

    let supabase: ReturnType<typeof createServerClient>;

    try {
        supabase = createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
            cookies: {
                getAll() {
                    return req.cookies.getAll();
                },
                setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
                    cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
                    response = NextResponse.next({ request: req });
                    cookiesToSet.forEach(({ name, value, options }) => {
                        response.cookies.set(name, value, options);
                    });
                },
            },
        });
    } catch (error) {
        const { logWarn } = await import('@/lib/log');
        logWarn('middleware', 'Supabase runtime configuration is invalid', error);
        return applySecurityHeaders(response);
    }

    try {
        // Only refreshes an expiring session into the cookies: a page cannot write them. Nothing is decided here, every page and route
        // checks the person with getUser(). getClaims() asked Supabase Auth on each page as well, because the project signs its tokens
        // with a shared secret, and nobody used the answer (B-102). A session that was ended on another device is noticed by that check, and
        // the browser forgets it on the sign-in page.
        const { error } = await supabase.auth.getSession();
        if (error) {
            if (isInvalidRefreshTokenError(error)) {
                response = clearInvalidSupabaseSession(req);
            }
            return applySecurityHeaders(response);
        }
    } catch (error) {
        if (isInvalidRefreshTokenError(error)) {
            return applySecurityHeaders(clearInvalidSupabaseSession(req));
        }

        const { logWarn } = await import('@/lib/log');
        logWarn('middleware', 'Supabase user lookup failed', error);
    }

    return applySecurityHeaders(response);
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
        '/((?!_next/static|_next/image|api/|admin/api/analytics/track$|sb/|favicon.ico|robots.txt|sitemap.xml|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|txt|xml|js|css|map)$).*)',
        // Sentry Uptime (app/uptime/page.tsx) passes through here too, only so that this function stays started:
        // its start added about a second to the first page after a pause. handleRequest returns early for /api.
        { source: '/api/health', has: [{ type: 'header', key: 'user-agent', value: 'SentryUptimeBot/.*' }] },
    ],
};
