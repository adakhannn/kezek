import { HELP_ROLES } from '@shared-client/help';
import type { MetadataRoute } from 'next';

import { getPublicSiteOrigin } from '@/lib/siteOrigin';

/** One answer of the catalogue function never holds more rows than this. */
const PAGE = 50;
/** A guard against an endless loop, not a limit anybody meets soon: 5 000 salons. */
const MAX_PAGES = 100;

/** The salons of the catalogue (public_catalog_businesses): approved AND open for booking, as on the home page. */
async function catalogueSlugs(supabaseUrl: string, anonKey: string): Promise<string[]> {
    const slugs: string[] = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
        const response = await fetch(
            `${supabaseUrl}/rest/v1/rpc/public_catalog_businesses?p_order=name&p_limit=${PAGE}&p_offset=${page * PAGE}`,
            { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` }, next: { revalidate: 3600 } },
        );
        if (!response.ok) throw new Error(`catalogue answered ${response.status}`);
        const { rows = [], total = 0 } = (await response.json()) as { rows?: Array<{ slug?: string | null }>; total?: number };
        slugs.push(...rows.flatMap(({ slug }) => (slug ? [slug] : [])));
        if (rows.length < PAGE || (page + 1) * PAGE >= total) break;
    }
    return slugs;
}

/**
 * The public pages and every salon a person can book. A salon that is approved but not ready yet opens as «готовится к
 * запуску»: search engines are not sent there.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const base = getPublicSiteOrigin();
    const entries: MetadataRoute.Sitemap = [
        { url: `${base}/`, changeFrequency: 'daily', priority: 0.8 },
        { url: `${base}/business`, changeFrequency: 'weekly', priority: 0.7 },
        { url: `${base}/pricing`, changeFrequency: 'weekly', priority: 0.6 },
        ...['/help', ...HELP_ROLES.map((role) => `/help/${role}`)].map((path) => ({ url: `${base}${path}`, changeFrequency: 'monthly' as const, priority: 0.5 })),
    ];
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) return entries;

    try {
        return [
            ...entries,
            ...(await catalogueSlugs(supabaseUrl, anonKey))
                .map((slug) => ({ url: `${base}/b/${slug}`, changeFrequency: 'daily' as const, priority: 0.7 })),
        ];
    } catch {
        return entries;
    }
}
