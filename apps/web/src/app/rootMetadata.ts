import type { Metadata } from 'next';

import { getT } from './_components/i18n/server';

import { metadataBase, socialPreview } from '@/lib/socialPreview';

type Locale = 'ru' | 'ky' | 'en';

/**
 * The site-wide default metadata in the visitor's language: pages without their own title
 * (404, a booking while it loads, ...) show the home page's title, never an English default on a
 * Russian or Kyrgyz page.
 */
export function rootMetadata(locale: Locale): Metadata {
    const t = getT(locale);
    return {
        metadataBase: metadataBase(),
        title: t('home.seo.title'),
        description: t('home.seo.description'),
        // Without it a link sent in WhatsApp or Telegram was a bare address (docs/BUGS.md B-043).
        openGraph: socialPreview(),
        manifest: '/manifest.webmanifest',
        icons: [
            // The small drawing is the face alone: the strings of the sign are lost under 40 px.
            { rel: 'icon', url: '/favicon-48.png', sizes: '48x48', type: 'image/png' },
            { rel: 'icon', url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
            { rel: 'apple-touch-icon', url: '/apple-touch-icon.png', sizes: '180x180' },
        ],
        other: {
            'facebook-domain-verification': 'g5lm3sbfqpeijkt93lqgoxg65tqlz3',
        },
    };
}
