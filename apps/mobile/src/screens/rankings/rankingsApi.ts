import {
    isRankingCity,
    isRankingPeriodKind,
    isSpecialtySlug,
    type RankingCity,
    type RankingPeriodKind,
    type SpecialtySlug,
} from '@shared-client/rankings';

import { apiRequest } from '../../lib/api';
import { STAFF_ID_HEADER } from '../../lib/staffSelectionStorage';
import { ensureCurrentBusiness } from '../manage/currentBusiness';

/**
 * The master rankings routes (docs/api/BOOKING_AND_CATALOG.md «Рейтинг лучших мастеров»,
 * docs/api/BUSINESS_WORKFLOWS.md): the public top, the master's consent and places, the owner's block.
 */

export type RankingGroup = { city: RankingCity; specialty: SpecialtySlug; participants: number; reviews_count: number; published: boolean };
export type RankingPeriod = { period_kind: RankingPeriodKind; period_start: string; computed_at: string | null; groups: RankingGroup[] };
/**
 * Audit P2: the top shows only once a city has 10+ businesses with reviews. `rankingsOpen` false (or missing on an
 * older server) hides every entry to the top; `openCities` are the cities whose top may be shown.
 */
export type RankingPeriods = { periods: RankingPeriod[]; rankingsOpen: boolean; openCities: RankingCity[] };

export type RankingItem = {
    place: number;
    staff_id: string;
    full_name: string;
    avatar_url: string | null;
    branch_id: string | null;
    business: { id: string; name: string; slug: string };
    score: number;
    reviews_count: number;
    /** Share of the master's clients of the period who came back (0–1), null when unknown; missing on an older server. */
    returning_share?: number | null;
    /** Clients of the period counted for returning_share. */
    clients_count?: number;
};

export type RankingTop = {
    period_kind: RankingPeriodKind;
    period_start: string | null;
    city: RankingCity;
    specialty: SpecialtySlug;
    /** published: the top in items; few_participants: too few masters passed the threshold; anything else: no results yet. */
    status: 'published' | 'few_participants' | 'not_ready' | (string & {});
    participants: number;
    items: RankingItem[];
};

/** A place of a master (the master's cabinet) or of a master of the business (the owner's block). */
export type RankingPlace = {
    period_kind: RankingPeriodKind;
    period_start: string;
    city: RankingCity;
    specialty: SpecialtySlug;
    place: number;
    score: number;
    reviews_count: number;
    returning_share?: number | null;
    clients_count?: number;
    staff_id?: string;
    full_name?: string;
};

/** rankingsOpen (audit P2): the business's city has a public ranking; false or missing hides the card. */
export type StaffRankingState = { optIn: boolean; businessOptOut: boolean; places: RankingPlace[]; rankingsOpen: boolean };
export type OwnerRankingState = { optedOut: boolean; consenting: number; total: number; places: RankingPlace[]; rankingsOpen: boolean };

type Envelope<T> = { ok?: boolean; data?: T };

async function read<T>(endpoint: string, init?: RequestInit): Promise<T> {
    const response = await apiRequest<Envelope<T>>(endpoint, init);
    if (!response?.ok || response.data === undefined) throw new Error('Unexpected response');
    return response.data;
}

/** «64% клиентов возвращаются» needs a share 0–1; anything else is not shown. */
export function returningPercent(share: unknown): number | null {
    return typeof share === 'number' && Number.isFinite(share) && share >= 0 && share <= 1 ? Math.round(share * 100) : null;
}

/** Places with a city, specialty or period this app does not know (a newer server) are dropped. */
export function knownPlaces(places: unknown): RankingPlace[] {
    if (!Array.isArray(places)) return [];
    return places.filter((place): place is RankingPlace =>
        !!place && typeof place === 'object'
        && typeof (place as RankingPlace).place === 'number'
        && typeof (place as RankingPlace).period_start === 'string'
        && isRankingPeriodKind((place as RankingPlace).period_kind)
        && isRankingCity((place as RankingPlace).city)
        && isSpecialtySlug((place as RankingPlace).specialty));
}

export const rankingsApi = {
    periods: async (): Promise<RankingPeriods> => {
        const data = await read<{ periods?: RankingPeriod[]; rankingsOpen?: unknown; openCities?: unknown }>('/rankings/periods');
        const periods = (Array.isArray(data.periods) ? data.periods : []).filter(
            (period) => isRankingPeriodKind(period.period_kind) && typeof period.period_start === 'string',
        );
        const openCities = Array.isArray(data.openCities) ? data.openCities.filter(isRankingCity) : [];
        return {
            periods: periods.map((period) => ({ ...period, groups: Array.isArray(period.groups) ? period.groups : [] })),
            rankingsOpen: data.rankingsOpen === true,
            openCities,
        };
    },
    top: (params: { kind: RankingPeriodKind; start: string; city: RankingCity; specialty: SpecialtySlug }) => {
        const query = new URLSearchParams({ period: params.kind, start: params.start, city: params.city, specialty: params.specialty });
        return read<RankingTop>(`/rankings?${query.toString()}`);
    },
    /** The master's card is named by X-Kezek-Staff-Id (a master of several businesses has one card per business). */
    staffState: async (staffId: string): Promise<StaffRankingState> => {
        const data = await read<StaffRankingState>('/staff/ranking-consent', { headers: { [STAFF_ID_HEADER]: staffId } });
        return { optIn: !!data.optIn, businessOptOut: !!data.businessOptOut, places: knownPlaces(data.places), rankingsOpen: data.rankingsOpen === true };
    },
    setStaffConsent: (staffId: string, optIn: boolean) =>
        read<{ optIn: boolean }>('/staff/ranking-consent', {
            method: 'POST',
            headers: { [STAFF_ID_HEADER]: staffId },
            body: JSON.stringify({ optIn }),
        }),
    /** The route acts on the current business, so the screen's business is made current first. */
    ownerState: async (bizId: string): Promise<OwnerRankingState> => {
        await ensureCurrentBusiness(bizId);
        const data = await read<OwnerRankingState>('/dashboard/rankings');
        return { optedOut: !!data.optedOut, consenting: Number(data.consenting) || 0, total: Number(data.total) || 0, places: knownPlaces(data.places),
            rankingsOpen: data.rankingsOpen === true };
    },
};

export const rankingKeys = {
    periods: ['rankings', 'periods'] as const,
    top: (kind: string, start: string, city: string, specialty: string) => ['rankings', 'top', kind, start, city, specialty] as const,
    staff: (staffId: string | null | undefined) => ['rankings', 'staff', staffId ?? ''] as const,
    owner: (bizId: string) => ['manage', bizId, 'rankings'] as const,
};
