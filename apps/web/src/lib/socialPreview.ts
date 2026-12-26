import type { Metadata } from 'next';

import { getPublicSiteOrigin } from '@/lib/siteOrigin';
import { displayAvatarUrl } from '@/lib/supabaseProxyClient';

type OpenGraph = NonNullable<Metadata['openGraph']>;

/** public/og.png, drawn from docs/brand/og.html (1200 × 630). */
export const DEFAULT_PREVIEW_IMAGE = { url: '/og.png', width: 1200, height: 630 };

/**
 * The card a messenger shows for a link (og:*). Next.js replaces the whole `openGraph` of the layout with the one of a
 * page, so a page that sets its own takes everything from here; the title and the description come from the page's
 * metadata when they are not given.
 */
export function socialPreview({ image, ...own }: { title?: string; description?: string; url?: string; image?: string | null } = {}): OpenGraph {
    return {
        type: 'website',
        siteName: 'Kelchi',
        ...own,
        images: [image ? { url: image } : DEFAULT_PREVIEW_IMAGE],
    };
}

/** The salon's cover, else its logo, by the address that opens in Kyrgyzstan (the storage proxy, when it is on). */
export function salonPreviewImage(salon: { cover_url?: string | null; logo_url?: string | null }): string | null {
    return displayAvatarUrl(salon.cover_url || salon.logo_url) || null;
}

/** Relative preview images are resolved against the site's own address. */
export const metadataBase = () => new URL(getPublicSiteOrigin());
