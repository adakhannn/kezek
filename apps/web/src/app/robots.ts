import type { MetadataRoute } from 'next';

import { getPublicSiteOrigin } from '@/lib/siteOrigin';

/**
 * The sitemaps protocol requires an absolute sitemap URL. `/rr/<token>` (return-reminder links) carries a
 * personal token: never crawled (the page is noindex too).
 */
export default function robots(): MetadataRoute.Robots {
    return {
        rules: {
            userAgent: '*',
            allow: '/',
            disallow: ['/admin', '/administrator', '/api', '/auth', '/cabinet', '/dashboard', '/staff', '/select-business', '/select-cabinet', '/reception', '/rr', '/weekly-digest'],
        },
        sitemap: `${getPublicSiteOrigin()}/sitemap.xml`,
    };
}
