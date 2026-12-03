/**
 * Master rankings (docs/RATINGS_V2.md §3): monthly and yearly top-10 per city and specialty, frozen
 * snapshots. Shared by the website and the app: the cities, the specialties, the period arithmetic in
 * Asia/Bishkek and the badge a master card shows.
 */

export const RANKING_CITIES = ['osh', 'bishkek', 'other'] as const;
export type RankingCity = (typeof RANKING_CITIES)[number];

export const SPECIALTY_SLUGS = ['hair', 'barber', 'nails', 'brows_lashes', 'cosmetology', 'massage', 'makeup', 'other'] as const;
export type SpecialtySlug = (typeof SPECIALTY_SLUGS)[number];

export type RankingPeriodKind = 'month' | 'year';

/** A badge from GET responses (`badge` of a public master); null = no place in the last 12 months. */
export type RankingBadge = {
    place: number;
    period_kind: RankingPeriodKind;
    /** YYYY-MM-01 (month) or YYYY-01-01 (year). */
    period_start: string;
    city: RankingCity;
    specialty: SpecialtySlug;
};

export type RankingBadgeTier = 'top1' | 'top3' | 'top10';

export function isRankingCity(value: unknown): value is RankingCity {
    return typeof value === 'string' && (RANKING_CITIES as readonly string[]).includes(value);
}

export function isSpecialtySlug(value: unknown): value is SpecialtySlug {
    return typeof value === 'string' && (SPECIALTY_SLUGS as readonly string[]).includes(value);
}

export function isRankingPeriodKind(value: unknown): value is RankingPeriodKind {
    return value === 'month' || value === 'year';
}

/** «№1», «Топ-3» or «Топ-10». */
export function rankingBadgeTier(place: number): RankingBadgeTier {
    if (place <= 1) return 'top1';
    if (place <= 3) return 'top3';
    return 'top10';
}

/** A period start as the API takes it: YYYY-MM-01 for a month, YYYY-01-01 for a year. */
export function isValidPeriodStart(kind: RankingPeriodKind, start: string): boolean {
    const match = /^(\d{4})-(\d{2})-01$/.exec(start);
    if (!match) return false;
    const month = Number(match[2]);
    if (month < 1 || month > 12) return false;
    return kind === 'month' || month === 1;
}

/** Today's date in Asia/Bishkek (UTC+6, no DST) as YYYY-MM-DD. */
export function bishkekToday(now: Date = new Date()): string {
    return new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** The last finished month and year, by the Asia/Bishkek calendar. */
export function lastFinishedPeriods(now: Date = new Date()): { month: string; year: string } {
    const [y, m] = bishkekToday(now).split('-').map(Number);
    const prevMonth = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`;
    return { month: prevMonth, year: `${y - 1}-01-01` };
}

const CITY_CENTRES: ReadonlyArray<[Exclude<RankingCity, 'other'>, number, number]> = [
    ['osh', 40.5283, 72.7985],
    ['bishkek', 42.8746, 74.5698],
];

/** Within 40 km of the centre of Osh = osh, of Bishkek = bishkek, other coordinates = other (the migration's rule). */
export function cityFromCoordinates(lat: number | null | undefined, lon: number | null | undefined): RankingCity | null {
    if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const rad = (deg: number) => (deg * Math.PI) / 180;
    for (const [city, cLat, cLon] of CITY_CENTRES) {
        const a = Math.sin(rad(lat - cLat) / 2) ** 2 + Math.cos(rad(lat)) * Math.cos(rad(cLat)) * Math.sin(rad(lon - cLon) / 2) ** 2;
        if (2 * 6371 * Math.asin(Math.sqrt(a)) <= 40) return city;
    }
    return 'other';
}
