import { useQuery } from '@tanstack/react-query';

import { apiRequest } from '../../lib/api';
import type { RootStackParamList } from '../../navigation/types';

/**
 * «Записаться снова» (docs/REBOOK.md, docs/api/CLIENT_AND_AUTH_FLOWS.md#get-apimobilerebook-candidates):
 * the last distinct (business, master, services) combinations of the client's completed visits, each with
 * the preset the booking flow starts from. The booking itself re-checks everything.
 */

export type RebookAction = 'slots' | 'choose_staff' | 'business_page';

export type RebookService = { id: string; name_ru: string; name_ky?: string | null; name_en?: string | null };

export type RebookCandidate = {
    booking_id: string;
    last_visit_at: string;
    action: RebookAction;
    business: { id: string; slug: string; name: string; tz?: string | null };
    branch: { id: string; name: string } | null;
    staff: { id: string; full_name: string } | null;
    staff_available: boolean;
    services: RebookService[];
    preset: { branch_id: string; staff_id: string | null; service_ids: string[] };
    web_path?: string;
};

/** The block shows this many; the list asks for more so older visit cards find their combination too. */
export const REBOOK_BLOCK_SIZE = 3;
const REBOOK_FETCH_LIMIT = 10;

export const rebookKeys = {
    candidates: (userId: string | null | undefined) => ['rebook-candidates', userId ?? null] as const,
};

function isCandidate(value: unknown): value is RebookCandidate {
    const item = value as Partial<RebookCandidate> | null;
    return !!item
        && typeof item.booking_id === 'string'
        && (item.action === 'slots' || item.action === 'choose_staff' || item.action === 'business_page')
        && !!item.business && typeof item.business.slug === 'string' && !!item.business.slug
        && !!item.preset && typeof item.preset.branch_id === 'string' && Array.isArray(item.preset.service_ids)
        && Array.isArray(item.services);
}

export async function fetchRebookCandidates(): Promise<RebookCandidate[]> {
    const response = await apiRequest<{ ok?: boolean; data?: { candidates?: unknown } }>(
        `/api/mobile/rebook-candidates?limit=${REBOOK_FETCH_LIMIT}`,
    );
    if (!response?.ok || !Array.isArray(response.data?.candidates)) {
        throw new Error('Unexpected rebook candidates response');
    }
    return response.data.candidates.filter(isCandidate);
}

/** The signed-in client's candidates; one shared query for the cabinet block and the visit buttons. */
export function useRebookCandidates(userId: string | null | undefined) {
    return useQuery({
        queryKey: rebookKeys.candidates(userId),
        queryFn: fetchRebookCandidates,
        enabled: !!userId,
        staleTime: 60_000,
    });
}

type Navigate = {
    navigate: <K extends 'Business' | 'Booking'>(screen: K, params: RootStackParamList[K]) => void;
};

/** Opens what the candidate's action says: the time step, the master step or the business page. */
export function openRebook(navigation: Navigate, candidate: RebookCandidate) {
    const { business, preset } = candidate;
    if (candidate.action === 'business_page' || preset.service_ids.length === 0) {
        navigation.navigate('Business', { slug: business.slug, previewName: business.name });
        return;
    }
    navigation.navigate('Booking', {
        slug: business.slug,
        previewName: business.name,
        branch: preset.branch_id,
        ...(candidate.action === 'slots' && preset.staff_id ? { staff: preset.staff_id } : {}),
        service: preset.service_ids,
        rebook: '1',
    });
}

/** The service names of a candidate in the app language, Russian as the fallback. */
export function rebookServicesText(services: RebookService[], locale: 'ru' | 'ky' | 'en'): string {
    return services
        .map((service) => (locale === 'ky' && service.name_ky) || (locale === 'en' && service.name_en) || service.name_ru)
        .filter(Boolean)
        .join(' + ');
}
