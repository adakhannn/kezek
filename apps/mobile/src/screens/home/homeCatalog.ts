import type { ClientAudience } from '@shared-client/audience';
import type { PublicBusinessDto } from '@shared-client/types';

import { apiRequest } from '../../lib/api';
import { logDebug, logWarn } from '../../lib/log';
import { supabase } from '../../lib/supabase';

import type { HomeBusiness } from './types';

export const BUSINESSES_PAGE_SIZE = 20;

type Envelope<T> = { ok?: boolean; data?: T };

function unwrapList<T>(payload: T[] | Envelope<T[]> | null | undefined): T[] {
    if (Array.isArray(payload)) return payload;
    if (payload && typeof payload === 'object' && Array.isArray(payload.data)) return payload.data;
    return [];
}

export function mapBusinessDto(business: PublicBusinessDto): HomeBusiness {
    return {
        id: business.id,
        name: business.name,
        slug: business.slug,
        address: business.address,
        phones: business.phones,
        categories: business.categories,
        review_avg: business.review_avg ?? null,
        review_count: business.review_count ?? 0,
        logo_url: business.logo_url ?? null,
        // «Обложка салона»: null or missing = the logo, then the monogram (SalonThumb).
        cover_url: business.cover_url ?? null,
    };
}

/** The query string of GET /api/mobile/businesses (search, specialty tile, side, page). */
export function catalogQuery({ search, specialty, audience, page, limit = BUSINESSES_PAGE_SIZE }: {
    search?: string | null;
    specialty?: string | null;
    audience?: ClientAudience | null;
    page: number;
    limit?: number;
}): string {
    const params = new URLSearchParams();
    if (search?.trim()) params.set('search', search.trim());
    if (specialty) params.set('specialty', specialty);
    if (audience) params.set('audience', audience);
    params.set('page', String(page));
    params.set('limit', String(limit));
    return `/mobile/businesses?${params.toString()}`;
}

/** One page of the catalogue. */
export async function fetchCatalogPage(args: Parameters<typeof catalogQuery>[0]): Promise<HomeBusiness[]> {
    const payload = await apiRequest<PublicBusinessDto[] | Envelope<PublicBusinessDto[]>>(catalogQuery(args));
    const data = unwrapList(payload);
    logDebug('HomeScreen', 'Businesses loaded', { count: data.length });
    return data.map(mapBusinessDto);
}

/**
 * Addresses of the active branches of the loaded salons, by branch id: a row shows the address of
 * the branch its nearest time belongs to. A failure only falls back to the business address.
 */
export async function fetchBranchAddresses(businessIds: readonly string[]): Promise<Record<string, string>> {
    if (businessIds.length === 0) return {};
    try {
        const result = await supabase.from('branches').select('id,address').in('biz_id', [...businessIds]).eq('is_active', true);
        if (result.error) throw result.error;
        const addresses: Record<string, string> = {};
        for (const branch of (result.data ?? []) as { id: string; address: string | null }[]) {
            if (branch.address?.trim()) addresses[branch.id] = branch.address.trim();
        }
        return addresses;
    } catch (error) {
        logWarn('HomeScreen', 'Branch addresses are unavailable', error);
        return {};
    }
}
