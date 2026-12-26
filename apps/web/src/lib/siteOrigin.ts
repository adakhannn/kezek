/**
 * Public production origin: links in notifications, magic links, alerts, SEO metadata and legal pages are
 * built from this value; NEXT_PUBLIC_SITE_ORIGIN overrides it. kelchi.kg since 27 December 2026 (paid until
 * 27 December 2027). The address before it, kezek.vercel.app, still serves the API and sends its pages here
 * (next.config.ts). kezek.kg was lost to a third party in November 2026: it must never appear as a default.
 */
export const DEFAULT_SITE_ORIGIN = 'https://kelchi.kg';

/** The address before the move. A setting that still names it was left from then: it does not bring the address back. */
export const FORMER_SITE_HOST = 'kezek.vercel.app';

/**
 * Normalised public origin (no trailing slash or path). Safe in client
 * components: the env reference is static, so Next.js inlines it at build time.
 * A malformed value, or the address before the move, falls back to the default.
 */
export function getPublicSiteOrigin(): string {
    const configured = process.env.NEXT_PUBLIC_SITE_ORIGIN?.trim();
    try {
        const url = new URL(configured || DEFAULT_SITE_ORIGIN);
        return url.hostname === FORMER_SITE_HOST ? DEFAULT_SITE_ORIGIN : url.origin;
    } catch {
        return DEFAULT_SITE_ORIGIN;
    }
}

/** Host for display, e.g. "kelchi.kg". */
export function getPublicSiteHost(): string {
    return new URL(getPublicSiteOrigin()).host;
}
