import type { ClientAudience } from '@shared-client/audience';
import type { HomeFacts, MobileHomeDto } from '@shared-client/homePlates';

import { apiRequest } from '../../lib/api';

export type HomeFilters = { audience: ClientAudience | null; kind: string | null; q: string };

/** A page of the list with the filters it was read for: while another list is on its way, the present one keeps its own. */
export type HomePage = MobileHomeDto & { filters: HomeFilters };

/** What could not be read is not promised. */
export const NO_FACTS: HomeFacts = { queueExists: false, free: false };

/** GET /api/mobile/home: up to 20 places with what the screen says around them. Without the Authorization header, so the CDN answers for everybody. */
export async function fetchHomePage(filters: HomeFilters, page: number): Promise<HomePage> {
    const params = new URLSearchParams();
    if (filters.audience) params.set('audience', filters.audience);
    if (filters.kind) params.set('cat', filters.kind);
    if (filters.q) params.set('q', filters.q);
    params.set('page', String(page));
    const answer = await apiRequest<{ data?: MobileHomeDto }>(`/mobile/home?${params.toString()}`, { skipAuth: true });
    if (!answer?.data || !Array.isArray(answer.data.salons)) throw new Error('Invalid home response');
    return { ...answer.data, filters };
}
