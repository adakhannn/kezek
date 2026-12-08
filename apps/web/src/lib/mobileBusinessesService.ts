import { toBusinessAudience, type ClientAudience } from '@shared-client/audience';
import type { SpecialtySlug } from '@shared-client/rankings';
import type { PublicBusinessDto } from '@shared-client/types';

import { reportDatabaseError } from '@/lib/apiErrorHandler';
import { loadBookableBusinessIds } from '@/lib/publicCatalog';
import { specialtyBusinessIds } from '@/lib/publicSpecialties';
import type { DbQueryClient } from '@/lib/supabaseTypes';

const LOAD_FAILED = 'Не удалось загрузить список бизнесов';

type BusinessRow = {
    id: string | number;
    name: string | null;
    slug: string | null;
    address: string | null;
    phones: string[] | null;
    categories: string[] | null;
    review_avg: number | string | null;
    review_count: number | null;
    logo_url?: string | null;
    cover_url?: string | null;
    audience?: string | null;
};

export type MobileBusinessesResult =
    | {
          ok: true;
          data: PublicBusinessDto[];
      }
    | {
          ok: false;
          error: 'internal';
          message: string;
          details?: unknown;
          status: number;
      };

export async function listMobileBusinesses({
    supabase,
    search,
    category,
    page = 1,
    limit = 20,
    audience = null,
    specialty = null,
}: {
    supabase: DbQueryClient;
    search?: string;
    category?: string;
    page?: number;
    limit?: number;
    /** The client's side (docs/AUDIENCE_SPLIT.md): only businesses with a service for it; null = all. */
    audience?: ClientAudience | null;
    /** A specialty tile (direction C, package S5): only businesses with an active service of it; null = all. */
    specialty?: SpecialtySlug | null;
}): Promise<MobileBusinessesResult> {
    const rawSearch = (search ?? '').trim();
    const rawCategory = (category ?? '').trim();
    const safePage = Math.max(1, Math.floor(page));
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const from = (safePage - 1) * safeLimit;
    const to = from + safeLimit - 1;

    // Only businesses a client can really book (package 3), the same rule as the website catalog.
    const bookable = await loadBookableBusinessIds(supabase, audience);
    if (!bookable.ok) {
        return {
            ok: false,
            error: 'internal',
            // loadBookableBusinessIds already logged the database error.
            message: LOAD_FAILED,
            status: 500,
        };
    }

    let catalogIds = bookable.ids;
    if (specialty) {
        const narrowed = await specialtyBusinessIds(supabase, catalogIds, specialty, audience);
        if (!narrowed.ok) {
            return {
                ok: false,
                error: 'internal',
                message: reportDatabaseError('MobileBusinesses', narrowed.error, LOAD_FAILED),
                status: 500,
            };
        }
        catalogIds = narrowed.ids;
    }

    let query = supabase
        .from('businesses')
        .select('id,name,slug,address,phones,categories,review_avg,review_count,logo_url,cover_url,audience')
        .eq('is_approved', true)
        .in('id', catalogIds);

    if (rawSearch) {
        const safeQ = rawSearch.slice(0, 100).replace(/[%_\\]/g, (char) => `\\${char}`);
        const searchPattern = `%${safeQ}%`;
        query = query.or(`name.ilike.${searchPattern},address.ilike.${searchPattern}`);
    }

    if (rawCategory) {
        query = query.contains('categories', [rawCategory]);
    }

    const { data, error } = await query
        .order('name', { ascending: true })
        .range(from, to);

    if (error) {
        return {
            ok: false,
            error: 'internal',
            message: reportDatabaseError('MobileBusinesses', error, LOAD_FAILED),
            status: 500,
        };
    }

    const rows = (data ?? []) as BusinessRow[];

    return {
        ok: true,
        data: rows.map((business) => ({
            id: String(business.id),
            name: String(business.name ?? ''),
            slug: String(business.slug ?? ''),
            address: business.address ?? null,
            phones: Array.isArray(business.phones) ? business.phones : business.phones ?? null,
            categories: Array.isArray(business.categories) ? business.categories : business.categories ?? null,
            // The internal work index is not public any more (docs/RATINGS_V2.md); the field stays null.
            rating_score: null,
            review_avg: business.review_avg === null || business.review_avg === undefined ? null : Number(business.review_avg),
            review_count: business.review_count ?? 0,
            logo_url: business.logo_url ?? null,
            cover_url: business.cover_url ?? null,
            audience: toBusinessAudience(business.audience),
        })),
    };
}
