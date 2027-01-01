import { withSentryConfig } from '@sentry/nextjs';
import type { NextConfig } from 'next';

import { DEFAULT_SITE_ORIGIN, FORMER_SITE_HOST } from './src/lib/siteOrigin';

const localTunnelHost = process.env.NODE_ENV === 'development' && process.env.LOCAL_AUTH_PUBLIC_ORIGIN
    ? new URL(process.env.LOCAL_AUTH_PUBLIC_ORIGIN).hostname
    : null;

/**
 * A local Supabase stack (`supabase start`, used by the e2e suite) is served over http on a loopback
 * address that the https://*.supabase.co source below does not cover; the browser client calls it
 * directly. Only loopback origins are added, so the policy of a hosted project is unchanged.
 */
const localSupabaseConnectSources = (() => {
    try {
        const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
        if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return '';
        return ` ${url.origin} ${url.origin.replace(/^http/, 'ws')}`;
    } catch {
        return '';
    }
})();

/**
 * Security Headers для защиты от XSS, clickjacking, MIME sniffing и других атак.
 * Why each value (and why script-src has no nonce): docs/SECURITY_HEADERS.md. The middleware sets the
 * same non-CSP headers on the responses it builds (src/middleware.ts applySecurityHeaders).
 */
const securityHeaders = [
    {
        key: 'X-DNS-Prefetch-Control',
        value: 'on'
    },
    {
        key: 'Strict-Transport-Security',
        value: 'max-age=63072000; includeSubDomains; preload'
    },
    {
        // Nothing frames the site (no own iframes; the app's WebViews load it top-level).
        key: 'X-Frame-Options',
        value: 'DENY'
    },
    {
        key: 'X-Content-Type-Options',
        value: 'nosniff'
    },
    {
        // The legacy XSS auditor is removed from browsers and could be abused where it remains; CSP protects.
        key: 'X-XSS-Protection',
        value: '0'
    },
    {
        key: 'Referrer-Policy',
        value: 'origin-when-cross-origin'
    },
    {
        key: 'Permissions-Policy',
        // geolocation=(self) — разрешаем запрос геолокации на странице карты («Ближайший ко мне»)
        value: 'camera=(), microphone=(self), geolocation=(self)'
    },
    {
        key: 'Content-Security-Policy',
        value: [
            "default-src 'self'",
            // challenges.cloudflare.com: the Turnstile widget of the guest booking (api.js + its iframe)
            "script-src 'self' 'unsafe-eval' 'unsafe-inline' https://telegram.org https://challenges.cloudflare.com",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "img-src 'self' data: https: blob:",
            "font-src 'self' data: https://fonts.gstatic.com",
            // www.cloudflare.com: only the /network-check control probe (no-cors, timed, R25-31).
            // tiles.openfreemap.org: the pieces of the map (MAP_TILES_URL of @shared-client/mapStyle, docs/MAP.md).
            // WhatsApp (graph.facebook.com) and Telegram Bot API calls are server-side: not listed.
            "connect-src 'self' https://*.supabase.co https://www.cloudflare.com https://tiles.openfreemap.org wss://*.supabase.co https://*.ingest.sentry.io https://*.sentry.io" + localSupabaseConnectSources,
            // oauth.telegram.org: the Telegram Login Widget iframe; Google sign-in is a top-level redirect.
            "frame-src 'self' https://oauth.telegram.org https://challenges.cloudflare.com",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
            "upgrade-insecure-requests",
        ].join('; ')
    }
];

/**
 * The address of the site until 27 December 2026. Links and QR codes given out before lead to it, so its pages send
 * people on to the new address (docs/DOMAIN_LOSS_RUNBOOK.md). What is not a page stays where it is: the installed app,
 * the timers of the database, Telegram and Meta call the API there, Android reads /.well-known there, and the sign-in
 * with Yandex that the app began there ends there, its cookies belong to that host. A tab opened before the move can
 * still cancel a booking. Temporary (307): a browser remembers a permanent redirect, and the move could not be undone.
 */
const FORMER_HOST_PAGE =
    '/:page((?!api/|admin/api/|dashboard/api/|sb/|_|\\.well-known/|auth/callback|booking/[^/]+/cancel$|.*\\.[a-z0-9]+$).*)';

const nextConfig: NextConfig = {
    // Разрешаем dev-ресурсы только для текущего временного HTTPS-туннеля.
    allowedDevOrigins: localTunnelHost ? [localTunnelHost] : [],
    // Билд должен падать при ошибках типов
    typescript: { ignoreBuildErrors: false },

    // /favicon.ico отдаём нашу иконку (favicon-48.png), а не дефолтную от Vercel/Next
    async rewrites() {
        return {
            // Sentry Uptime reaches a page instead of the health route, so the function of the pages stays started
            // (app/uptime/page.tsx). Everyone else still gets {"ok":true} from /api/health.
            beforeFiles: [
                {
                    source: '/api/health',
                    has: [{ type: 'header' as const, key: 'user-agent', value: 'SentryUptimeBot/.*' }],
                    destination: '/uptime',
                },
            ],
            afterFiles: [{ source: '/favicon.ico', destination: '/favicon-48.png' }],
            fallback: [],
        };
    },
    
    // Прежний адрес сайта: страницы ведут на новый, остальное продолжает отвечать
    async redirects() {
        return [
            {
                source: FORMER_HOST_PAGE,
                has: [{ type: 'host' as const, value: FORMER_SITE_HOST }],
                destination: `${DEFAULT_SITE_ORIGIN}/:page`,
                permanent: false,
            },
            // The form without a service only led to the page of the business, after loading all of itself: five seconds on a slow phone.
            // Such links hang on posters and stand in profiles, so they go straight there; the branch and the master stay in the address.
            {
                source: '/b/:slug/booking',
                missing: [{ type: 'query' as const, key: 'service' }],
                destination: '/b/:slug',
                permanent: false,
            },
        ];
    },

    // Оптимизации для bundle size
    compiler: {
        // Errors only (ARCH-04): the unused tracing code of the Sentry SDK is left out of the bundles.
        define: { __SENTRY_TRACING__: false },
        // Удаляем console.log в production
        removeConsole: process.env.NODE_ENV === 'production' ? {
            exclude: ['error', 'warn'],
        } : false,
    },
    
    // Экспериментальные оптимизации
    experimental: {
        optimizePackageImports: [
            'date-fns',
            'date-fns-tz',
            'lucide-react',
            '@tanstack/react-query',
        ],
    },
    
    // Добавляем Security Headers ко всем ответам
    async headers() {
        return [
            {
                // Применяем ко всем путям
                source: '/:path*',
                headers: securityHeaders,
            },
            {
                // The library of the map (docs/MAP.md). One half of it runs apart from the page and keeps to the policy that came with its file,
                // for as long as a browser keeps the file. So this policy names no host: a new source of the map must reach those
                // who have looked at a map before.
                source: '/vendor/:path*',
                headers: [
                    { key: 'Content-Security-Policy', value: "default-src 'none'; script-src 'self'; connect-src https:" },
                    // The version is in the address. After a day the kept file still serves at once, and the browser asks behind it whether it is the same.
                    { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=31536000' },
                ],
            },
        ];
    },
};

const sentryConfig = {
    org: process.env.SENTRY_ORG,
    project: process.env.SENTRY_PROJECT,
    silent: !process.env.CI,
    widenClientFileUpload: true,
    authToken: process.env.SENTRY_AUTH_TOKEN,
};

export default withSentryConfig(nextConfig, sentryConfig);
