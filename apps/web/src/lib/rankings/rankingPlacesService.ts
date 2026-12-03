import { isRankingCity, isRankingPeriodKind, isSpecialtySlug, type RankingCity, type RankingPeriodKind, type SpecialtySlug } from '@shared-client/rankings';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import type { DbTableClient } from '@/lib/supabaseTypes';

/**
 * The master's consent and places (the master's cabinet) and the owner's block (docs/RATINGS_V2.md §3).
 * Service role reads scoped by the caller's staff card or business.
 */

export type RankingPlace = {
    period_kind: RankingPeriodKind;
    period_start: string;
    city: RankingCity;
    specialty: SpecialtySlug;
    place: number;
    score: number;
    reviews_count: number;
    /** Share of the master's clients of the period who came back (0–1), null without clients. */
    returning_share: number | null;
    clients_count: number;
};

export type StaffRankingState = {
    /** The master agreed to be published (staff.ranking_opt_in). */
    optIn: boolean;
    /** The owner keeps the business out (businesses.ranking_opt_out): the master is not ranked whatever optIn is. */
    businessOptOut: boolean;
    /** Top-10 places of the last 24 snapshots, newest first. */
    places: RankingPlace[];
};

export type OwnerRankingState = {
    optedOut: boolean;
    /** Active masters who agreed / all active masters. */
    consenting: number;
    total: number;
    /** Places of the business's masters in the last 12 months, newest first. */
    places: Array<RankingPlace & { staff_id: string; full_name: string }>;
};

type Failure = { ok: false; status: number; error: string; message: string };

type PlaceRow = {
    period_kind: string;
    period_start: string;
    city: string;
    place: number;
    score: number | string;
    reviews_count: number;
    returning_share: number | string | null;
    clients_count: number | null;
    staff_id: string;
    specialties: { slug: string } | null;
    staff?: { full_name: string | null } | null;
};

function toPlace(row: PlaceRow): RankingPlace | null {
    const slug = row.specialties?.slug;
    if (!isRankingPeriodKind(row.period_kind) || !isRankingCity(row.city) || !isSpecialtySlug(slug)) return null;
    return { period_kind: row.period_kind, period_start: row.period_start, city: row.city, specialty: slug, place: row.place, score: Number(row.score), reviews_count: row.reviews_count,
        returning_share: row.returning_share === null || row.returning_share === undefined ? null : Number(row.returning_share), clients_count: row.clients_count ?? 0 };
}

function failure(scope: string, error: unknown, message: string = DATABASE_FAILURE_MESSAGES.load): Failure {
    return { ok: false, status: 500, error: 'internal', message: reportDatabaseError(scope, error, message) };
}

/** Months back from today: the window of the owner's block and of the badge. */
function monthsAgo(months: number, now: Date): string {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
    return date.toISOString().slice(0, 10);
}

export async function readStaffRankingState(admin: DbTableClient, staffId: string, bizId: string): Promise<{ ok: true; data: StaffRankingState } | Failure> {
    const [staff, business, places] = await Promise.all([
        admin.from('staff').select('ranking_opt_in').eq('id', staffId).eq('biz_id', bizId).maybeSingle(),
        admin.from('businesses').select('ranking_opt_out').eq('id', bizId).maybeSingle(),
        admin
            .from('staff_rankings')
            .select('period_kind,period_start,city,place,score,reviews_count,returning_share,clients_count,staff_id,specialties(slug)')
            .eq('staff_id', staffId)
            .lte('place', 10)
            .order('period_start', { ascending: false })
            .order('place', { ascending: true })
            .limit(24),
    ]);
    if (staff.error) return failure('StaffRankingState', staff.error);
    if (business.error) return failure('StaffRankingState', business.error);
    if (places.error) return failure('StaffRankingState', places.error);
    return {
        ok: true,
        data: {
            optIn: staff.data?.ranking_opt_in === true,
            businessOptOut: business.data?.ranking_opt_out === true,
            places: ((places.data ?? []) as unknown as PlaceRow[]).map(toPlace).filter((place): place is RankingPlace => place !== null),
        },
    };
}

/** The master's own consent; returns the new state. */
export async function setStaffRankingConsent(admin: DbTableClient, staffId: string, bizId: string, optIn: boolean): Promise<{ ok: true; data: { optIn: boolean } } | Failure> {
    const { data, error } = await admin
        .from('staff')
        .update({ ranking_opt_in: optIn })
        .eq('id', staffId)
        .eq('biz_id', bizId)
        .select('ranking_opt_in')
        .maybeSingle();
    if (error) return failure('StaffRankingConsent', error, DATABASE_FAILURE_MESSAGES.save);
    if (!data) return { ok: false, status: 404, error: 'not_found', message: serverStaffRu['server.staff.staffNotFound'] };
    return { ok: true, data: { optIn: data.ranking_opt_in === true } };
}

export async function readOwnerRankingState(admin: DbTableClient, bizId: string, now: Date = new Date()): Promise<{ ok: true; data: OwnerRankingState } | Failure> {
    const [business, staff, places] = await Promise.all([
        admin.from('businesses').select('ranking_opt_out').eq('id', bizId).maybeSingle(),
        admin.from('staff').select('id,ranking_opt_in').eq('biz_id', bizId).eq('is_active', true),
        admin
            .from('staff_rankings')
            .select('period_kind,period_start,city,place,score,reviews_count,returning_share,clients_count,staff_id,specialties(slug),staff(full_name)')
            .eq('biz_id', bizId)
            .lte('place', 10)
            .gte('period_start', monthsAgo(12, now))
            .order('period_start', { ascending: false })
            .order('place', { ascending: true })
            .limit(50),
    ]);
    if (business.error) return failure('OwnerRankingState', business.error);
    if (staff.error) return failure('OwnerRankingState', staff.error);
    if (places.error) return failure('OwnerRankingState', places.error);
    const members = staff.data ?? [];
    return {
        ok: true,
        data: {
            optedOut: business.data?.ranking_opt_out === true,
            consenting: members.filter((member) => member.ranking_opt_in).length,
            total: members.length,
            places: ((places.data ?? []) as unknown as PlaceRow[]).flatMap((row) => {
                const place = toPlace(row);
                return place ? [{ ...place, staff_id: row.staff_id, full_name: row.staff?.full_name ?? '' }] : [];
            }),
        },
    };
}
