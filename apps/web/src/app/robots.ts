import type { MetadataRoute } from 'next';

import { getPublicSiteOrigin } from '@/lib/siteOrigin';

/**
 * The sitemaps protocol requires an absolute sitemap URL. `/rr/<token>` (return-reminder links) carries a
 * personal token: never crawled (the page is noindex too). `/q/<code>` is the QR of a salon's tablet, good for half an hour.
 * `/g/<code>` is a gift certificate: whoever has the address can pay with it. `/v/<key>` is the QR of one visit, `/h/<branch>` the QR that hangs in the hall.
 */
export default function robots(): MetadataRoute.Robots {
    return {
        rules: {
            userAgent: '*',
            allow: '/',
            disallow: ['/admin', '/administrator', '/api', '/auth', '/cabinet', '/dashboard', '/invite', '/staff', '/select-business', '/select-cabinet', '/reception', '/g', '/h/', '/q', '/rr', '/v/', '/weekly-digest'],
        },
        sitemap: `${getPublicSiteOrigin()}/sitemap.xml`,
    };
}
