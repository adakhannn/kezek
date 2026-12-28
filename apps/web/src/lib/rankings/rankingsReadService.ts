import {
    isRankingCity,
    isRankingPeriodKind,
    isSpecialtySlug,
    isValidPeriodStart,
    RANKING_CITIES,
    SPECIALTY_SLUGS,
    type RankingCity,
    type RankingPeriodKind,
    type SpecialtySlug,
} from '@shared-client/rankings';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import type { DbTableClient } from '@/lib/supabaseTypes';

/**
 * The public master rankings (docs/RATINGS_V2.md §3) read from the frozen snapshots with the service
 * role: the tables are closed to client sessions. Consent and the business opt-out are checked again at
 * read time, so a master who withdraws, or a business that opts out, disappears from past tops too
 * (their places stay empty: places are frozen).
 */

export const RANKING_PUBLIC_TOP = 10;

export type RankingTopItem = {
    place: number;
    staff_id: string;
    full_name: string;
    avatar_url: string | null;
    branch_id: string | null;
    business: { id: string; name: string; slug: string };
    /** The ranking score, 1–5: the Bayesian review mean blended with the smoothed returning-client share. */
    score: number;
    reviews_count: number;
    /** Share of the master's clients of the period who came back (0–1), null without clients. */
    returning_share: number | null;
    /** Distinct clients with a paid visit at the master in the period. */
    clients_count: number;
};

export type RankingTopStatus = 'published' | 'few_participants' | 'not_ready';

export type RankingTop = {
    period_kind: RankingPeriodKind;
    period_start: string | null;
    city: RankingCity;
    specialty: SpecialtySlug;
    /** published: the top below; few_participants: «Рейтинг появится, когда наберётся больше мастеров»; not_ready: no snapshot of the period. */
    status: RankingTopStatus;
    participants: number;
    items: RankingTopItem[];
};

export type RankingPeriodGroup = { city: RankingCity; specialty: SpecialtySlug; participants: number; reviews_count: number; published: boolean };

export type RankingPeriodsView = {
    periods: Array<{ period_kind: RankingPeriodKind; period_start: string; computed_at: string; groups: RankingPeriodGroup[] }>;
    cities: readonly RankingCity[];
    specialties: readonly SpecialtySlug[];
};

type Failure = { ok: false; status: number; error: string; message: string };
type Ok<T> = { ok: true; data: T };

const INVALID_PERIOD = { ok: false as const, status: 400, error: 'invalid_period', message: serverCommonRu['server.common.rankingPeriodInvalid'] };
const INVALID_CITY = { ok: false as const, status: 400, error: 'invalid_city', message: serverCommonRu['server.common.rankingCityInvalid'] };
const INVALID_SPECIALTY = { ok: false as const, status: 400, error: 'invalid_specialty', message: serverCommonRu['server.common.specialtyInvalid'] };

export type RankingTopQuery = { kind: RankingPeriodKind; start: string | null; city: RankingCity; specialty: SpecialtySlug };

/** GET /api/rankings query: period (month|year, default month), start (YYYY-MM-01, default the latest computed), city (default osh), specialty (required). */
export function parseRankingTopQuery(params: URLSearchParams): Ok<RankingTopQuery> | Failure {
    const kind = (params.get('period') || 'month').trim();
    if (!isRankingPeriodKind(kind)) return INVALID_PERIOD;
    const start = (params.get('start') || '').trim() || null;
    if (start !== null && !isValidPeriodStart(kind, start)) return INVALID_PERIOD;
    const city = (params.get('city') || 'osh').trim();
    if (!isRankingCity(city)) return INVALID_CITY;
    const specialty = (params.get('specialty') || '').trim();
    if (!isSpecialtySlug(specialty)) return INVALID_SPECIALTY;
    return { ok: true, data: { kind, start, city, specialty } };
}

function loadFailure(scope: string, error: unknown): Failure {
    return { ok: false, status: 500, error: 'internal', message: reportDatabaseError(scope, error, DATABASE_FAILURE_MESSAGES.load) };
}

type SnapshotRow = {
    place: number;
    score: number | string;
    reviews_count: number;
    returning_share: number | string | null;
    clients_count: number | null;
    staff_id: string;
    staff: { full_name: string | null; avatar_url: string | null; branch_id: string | null; is_active: boolean | null; ranking_opt_in: boolean } | null;
    businesses: { id: string; name: string | null; slug: string | null; is_approved: boolean | null; in_catalog: boolean; ranking_opt_out: boolean } | null;
};

/** The published top of one period, city and specialty. */
export async function readRankingTop(admin: DbTableClient, query: RankingTopQuery): Promise<Ok<RankingTop> | Failure> {
    let start = query.start;
    if (!start) {
        const latest = await admin
            .from('staff_ranking_periods')
            .select('period_start')
            .eq('period_kind', query.kind)
            .order('period_start', { ascending: false })
            .limit(1)
            .maybeSingle();
        if (latest.error) return loadFailure('RankingsTop', latest.error);
        start = latest.data?.period_start ?? null;
    }
    const base = { period_kind: query.kind, period_start: start, city: query.city, specialty: query.specialty };
    if (!start) return { ok: true, data: { ...base, status: 'not_ready', participants: 0, items: [] } };

    const period = await admin
        .from('staff_ranking_periods')
        .select('period_start')
        .eq('period_kind', query.kind)
        .eq('period_start', start)
        .maybeSingle();
    if (period.error) return loadFailure('RankingsTop', period.error);
    if (!period.data) return { ok: true, data: { ...base, status: 'not_ready', participants: 0, items: [] } };

    const specialty = await admin.from('specialties').select('id').eq('slug', query.specialty).maybeSingle();
    if (specialty.error) return loadFailure('RankingsTop', specialty.error);
    if (!specialty.data) return { ok: true, data: { ...base, status: 'few_participants', participants: 0, items: [] } };

    const group = await admin
        .from('staff_ranking_groups')
        .select('participants,published')
        .eq('period_kind', query.kind)
        .eq('period_start', start)
        .eq('city', query.city)
        .eq('specialty_id', specialty.data.id)
        .maybeSingle();
    if (group.error) return loadFailure('RankingsTop', group.error);
    const participants = group.data?.participants ?? 0;
    if (!group.data?.published) return { ok: true, data: { ...base, status: 'few_participants', participants, items: [] } };

    const rows = await admin
        .from('staff_rankings')
        .select('place,score,reviews_count,returning_share,clients_count,staff_id,staff(full_name,avatar_url,branch_id,is_active,ranking_opt_in),businesses(id,name,slug,is_approved,in_catalog,ranking_opt_out)')
        .eq('period_kind', query.kind)
        .eq('period_start', start)
        .eq('city', query.city)
        .eq('specialty_id', specialty.data.id)
        .lte('place', RANKING_PUBLIC_TOP)
        .order('place', { ascending: true });
    if (rows.error) return loadFailure('RankingsTop', rows.error);

    const items: RankingTopItem[] = [];
    for (const row of (rows.data ?? []) as unknown as SnapshotRow[]) {
        const staff = row.staff;
        const business = row.businesses;
        // Consent can be withdrawn, a business can opt out or leave the catalogue after the snapshot.
        if (!staff?.ranking_opt_in || staff.is_active === false || !business || business.ranking_opt_out) continue;
        if (business.is_approved === false || business.in_catalog === false) continue;
        items.push({
            place: row.place,
            staff_id: row.staff_id,
            full_name: staff.full_name ?? '',
            avatar_url: staff.avatar_url ?? null,
            branch_id: staff.branch_id ?? null,
            business: { id: business.id, name: business.name ?? '', slug: business.slug ?? '' },
            score: Number(row.score),
            reviews_count: row.reviews_count,
            returning_share: row.returning_share == null ? null : Number(row.returning_share),
            clients_count: row.clients_count ?? 0,
        });
    }
    return { ok: true, data: { ...base, status: 'published', participants, items } };
}

type GroupRow = { period_kind: string; period_start: string; city: string; participants: number; reviews_count: number; published: boolean; specialties: { slug: string } | null };

/** GET /api/rankings/periods: the computed periods (newest first, at most 24 months and 5 years) and their groups. */
export async function readRankingPeriods(admin: DbTableClient): Promise<Ok<RankingPeriodsView> | Failure> {
    const periods = await admin
        .from('staff_ranking_periods')
        .select('period_kind,period_start,computed_at')
        .order('period_start', { ascending: false })
        .limit(40);
    if (periods.error) return loadFailure('RankingsPeriods', periods.error);
    const list = (periods.data ?? []).filter((row) => isRankingPeriodKind(row.period_kind));
    if (list.length === 0) return { ok: true, data: { periods: [], cities: RANKING_CITIES, specialties: SPECIALTY_SLUGS } };

    const groups = await admin
        .from('staff_ranking_groups')
        .select('period_kind,period_start,city,participants,reviews_count,published,specialties(slug)')
        .in('period_start', [...new Set(list.map((row) => row.period_start))]);
    if (groups.error) return loadFailure('RankingsPeriods', groups.error);

    const byPeriod = new Map<string, RankingPeriodGroup[]>();
    for (const row of (groups.data ?? []) as unknown as GroupRow[]) {
        const slug = row.specialties?.slug;
        if (!isRankingCity(row.city) || !isSpecialtySlug(slug)) continue;
        const key = `${row.period_kind}:${row.period_start}`;
        byPeriod.set(key, [...(byPeriod.get(key) ?? []), { city: row.city, specialty: slug, participants: row.participants, reviews_count: row.reviews_count, published: row.published }]);
    }
    const order = (group: RankingPeriodGroup) => RANKING_CITIES.indexOf(group.city) * 100 + SPECIALTY_SLUGS.indexOf(group.specialty);
    const months = list.filter((row) => row.period_kind === 'month').slice(0, 24);
    const years = list.filter((row) => row.period_kind === 'year').slice(0, 5);
    return {
        ok: true,
        data: {
            periods: [...months, ...years].map((row) => ({
                period_kind: row.period_kind as RankingPeriodKind,
                period_start: row.period_start,
                computed_at: row.computed_at,
                groups: (byPeriod.get(`${row.period_kind}:${row.period_start}`) ?? []).sort((a, b) => order(a) - order(b)),
            })),
            cities: RANKING_CITIES,
            specialties: SPECIALTY_SLUGS,
        },
    };
}
