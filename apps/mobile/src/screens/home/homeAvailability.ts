/*
 * Home of direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §3.1–§3.3, §5.1): the data of
 * the service tiles and of the salon rows (nearest free time, the day strip, the promo flag), and the
 * pure rules that split the loaded salons into «Свободно сегодня» and «Позже».
 *
 * Free time comes only from package S (GET /api/public/availability), which reuses the time step's
 * slot resolvers — the home never computes it another way. Both public routes are called without the
 * Authorization header, so the CDN can cache one answer for everyone (docs/api/BOOKING_AND_CATALOG.md).
 */

import { addDays, format } from 'date-fns';
import {
    AVAILABILITY_LOOKAHEAD_DAYS,
    localDayAndMinutes,
    parseClockMinutes,
    type AvailabilityWindow,
    type HoursInterval,
} from '@shared-client/availability';
import type { ClientAudience } from '@shared-client/audience';
import type { ClosedDay } from '@shared-client/branchClosures';
import { formatCalendarDayShort } from '@shared-client/visitFormat';

import { apiRequest } from '../../lib/api';
import type { Locale } from '../../i18n';
import type { HomeBusiness } from './types';

/** Home days are Asia/Bishkek dates, not the device zone (direction §3.2). */
export const HOME_TIME_ZONE = 'Asia/Bishkek';

/** The specialties that may get a tile, in the table's `sort` order; `other` never does. */
export const SPECIALTY_SLUGS = ['hair', 'barber', 'nails', 'brows_lashes', 'cosmetology', 'massage', 'makeup'] as const;
export type SpecialtySlug = (typeof SPECIALTY_SLUGS)[number];

export function isSpecialtySlug(value: unknown): value is SpecialtySlug {
    return typeof value === 'string' && (SPECIALTY_SLUGS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------------------------
// API shapes (package S contracts)
// ---------------------------------------------------------------------------------------------

export type AvailabilityNearest = { day: string; startAt: string };

export type AvailabilityBranch = {
    branchId: string;
    status: 'ok' | 'unavailable';
    /** R12 (newer servers): this branch has a promotion valid today; absent → the business flag. */
    hasPromotion?: boolean;
    hours?: HoursInterval[];
    window?: AvailabilityWindow;
    cellMin?: number;
    mask?: string;
    freeCount?: number;
    nearest?: AvailabilityNearest | null;
    /** Newer servers, only on a day the branch is closed for: until when and the salon's words. */
    closure?: ClosedDay;
};

export type AvailabilityBusiness = {
    bizId: string;
    tz: string;
    hasPromotion: boolean;
    nearest: (AvailabilityNearest & { branchId: string }) | null;
    branches: AvailabilityBranch[];
};

export type AvailabilityAnswer = {
    day: string;
    generatedAt: string;
    businesses: AvailabilityBusiness[];
};

export type SpecialtyTile = { slug: SpecialtySlug; salonCount: number };

type Envelope<T> = { ok?: boolean; data?: T };

function unwrap<T>(payload: T | Envelope<T> | null | undefined): T | null {
    if (payload && typeof payload === 'object' && 'data' in (payload as Envelope<T>)) {
        return (payload as Envelope<T>).data ?? null;
    }
    return (payload as T) ?? null;
}

/** At most this many businesses per availability request (S3 `biz`). */
export const AVAILABILITY_BIZ_LIMIT = 20;

/** GET /api/public/availability for one page of home salons (≤ 20 ids) on `day`. */
export async function fetchHomeAvailability({ day, bizIds, specialty, audience }: {
    day: string;
    bizIds: readonly string[];
    specialty: string | null;
    audience: ClientAudience | null;
}): Promise<AvailabilityAnswer> {
    const params = new URLSearchParams();
    params.set('day', day);
    params.set('biz', bizIds.slice(0, AVAILABILITY_BIZ_LIMIT).join(','));
    if (specialty) params.set('specialty', specialty);
    if (audience) params.set('audience', audience);
    const payload = await apiRequest<AvailabilityAnswer | Envelope<AvailabilityAnswer>>(
        `/public/availability?${params.toString()}`,
        { skipAuth: true },
    );
    const answer = unwrap(payload);
    if (!answer || !Array.isArray(answer.businesses)) throw new Error('Invalid availability response');
    return answer;
}

/** GET /api/public/specialties: the tiles, only specialties with salons; unknown slugs are dropped. */
export async function fetchSpecialtyTiles(audience: ClientAudience | null): Promise<SpecialtyTile[]> {
    const query = audience ? `?audience=${audience}` : '';
    const payload = await apiRequest<SpecialtyTile[] | Envelope<SpecialtyTile[]>>(`/public/specialties${query}`, { skipAuth: true });
    const rows = unwrap(payload);
    if (!Array.isArray(rows)) throw new Error('Invalid specialties response');
    return rows.filter((row) => isSpecialtySlug(row?.slug) && row.salonCount > 0);
}

// ---------------------------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------------------------

/** Today as YYYY-MM-DD in Asia/Bishkek. */
export function homeToday(now: Date = new Date()): string {
    return localDayAndMinutes(now, HOME_TIME_ZONE)?.day ?? format(now, 'yyyy-MM-dd');
}

/** A YYYY-MM-DD day plus `n` days (calendar arithmetic at noon, so no zone can shift it). */
export function addIsoDays(day: string, n: number): string {
    return format(addDays(new Date(`${day}T12:00:00`), n), 'yyyy-MM-dd');
}

/** The 14 days the home can show: today … today + 13 (the availability lookahead). */
export function homeDays(today: string): string[] {
    return Array.from({ length: AVAILABILITY_LOOKAHEAD_DAYS }, (_, index) => addIsoDays(today, index));
}

export type HomeDayChoice = 'today' | 'tomorrow' | 'other';

export function dayChoiceOf(day: string, today: string): HomeDayChoice {
    if (day === today) return 'today';
    if (day === addIsoDays(today, 1)) return 'tomorrow';
    return 'other';
}

/**
 * A short date, the same text as the website: `formatCalendarDayShort` — «Пт, 11 дек.» /
 * «Жм, 11-декабрь» / «Fri, Dec 11» (the year is added outside the current one). `lower` lowers the
 * first letter except in English, as the website does under a nearest time and in «Ваша запись».
 */
export function formatShortDay(
    day: string,
    locale: Locale,
    { lower = false, now = new Date() }: { lower?: boolean; now?: Date } = {},
): string {
    const text = formatCalendarDayShort(day, locale, now);
    return lower && locale !== 'en' ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

// ---------------------------------------------------------------------------------------------
// Rows and sections
// ---------------------------------------------------------------------------------------------

/** What the right-hand block of a row shows. */
export type NearestBlock =
    | { kind: 'time'; time: string; dayKind: 'today' | 'tomorrow' | 'date'; day: string }
    /** Nothing free within the lookahead. */
    | { kind: 'none' }
    /** Availability still loading or failed: the row shows no block (no spinner, no error). */
    | { kind: 'unknown' };

export type StripData = { windowStart: number; cells: boolean[]; nowMinutes: number | null };

export type SalonRowModel = {
    business: HomeBusiness;
    nearest: NearestBlock;
    /** The branch the time belongs to (the row opens the salon page on it). */
    branchId: string | null;
    hasPromotion: boolean;
    /** Only in the «Свободно …» section. */
    strip: StripData | null;
};

export type HomeSections =
    /** Availability unknown (loading or failed) or a search: one list in catalogue order. */
    | { kind: 'plain'; rows: SalonRowModel[] }
    | { kind: 'split'; free: SalonRowModel[]; later: SalonRowModel[] };

/** «0011…» → [false, false, true, true, …]. */
export function maskToCells(mask: string): boolean[] {
    return Array.from(mask, (char) => char === '1');
}

function hasWorkingAnswer(entry: AvailabilityBusiness): boolean {
    return entry.branches.some((branch) => branch.status === 'ok');
}

function nearestBlockOf(entry: AvailabilityBusiness | undefined, today: string): NearestBlock {
    if (!entry || !hasWorkingAnswer(entry)) return { kind: 'unknown' };
    return nearestBlockAt(entry.nearest?.startAt ?? null, entry.tz, today);
}

/**
 * The right-hand block for one nearest start (S3 `nearest.startAt`, business or branch level): a
 * start gives its local time and day kind, null = nothing within 14 days, an unreadable time = unknown.
 */
export function nearestBlockAt(startAt: string | null, tz: string | null | undefined, today: string): NearestBlock {
    if (!startAt) return { kind: 'none' };
    const local = localDayAndMinutes(startAt, tz || HOME_TIME_ZONE);
    if (!local) return { kind: 'unknown' };
    const time = `${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}`;
    const dayKind = local.day === today ? 'today' : local.day === addIsoDays(today, 1) ? 'tomorrow' : 'date';
    return { kind: 'time', time, dayKind, day: local.day };
}

function stripOf(entry: AvailabilityBusiness, day: string, today: string, now: Date): StripData | null {
    const branch = entry.branches.find((item) => item.branchId === entry.nearest?.branchId);
    if (!branch || branch.status !== 'ok' || !branch.mask || !branch.window) return null;
    const windowStart = parseClockMinutes(branch.window.start);
    if (windowStart === null) return null;
    const local = day === today ? localDayAndMinutes(now, entry.tz || HOME_TIME_ZONE) : null;
    return { windowStart, cells: maskToCells(branch.mask), nowMinutes: local && local.day === day ? local.minutes : null };
}

function rowOf(business: HomeBusiness, entry: AvailabilityBusiness | undefined, today: string): SalonRowModel {
    return {
        business,
        nearest: nearestBlockOf(entry, today),
        branchId: entry?.nearest?.branchId ?? null,
        hasPromotion: Boolean(entry?.hasPromotion),
        strip: null,
    };
}

function startOf(entry: AvailabilityBusiness | undefined): number {
    const at = entry?.nearest ? Date.parse(entry.nearest.startAt) : NaN;
    return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
}

/**
 * The home lists (direction §5.1): salons with a free start on `day` («Свободно …», by the nearest
 * start, with strips), then the rest («Позже», by their nearest start; then salons whose answer failed,
 * then those with nothing in 14 days, each in catalogue order). Without an answer — loading, failed or a search — one plain list.
 * Sorting works within the loaded pages only (plan W2/M2 risk: ≤ 20 salons per page).
 */
export function buildHomeSections({ businesses, availability, day, today, plain = false, now = new Date() }: {
    businesses: readonly HomeBusiness[];
    /** Answers by business id; null while nothing arrived or everything failed. */
    availability: ReadonlyMap<string, AvailabilityBusiness> | null;
    day: string;
    today: string;
    /** A search shows one list with times but no strips and no sections. */
    plain?: boolean;
    now?: Date;
}): HomeSections {
    if (!availability) return { kind: 'plain', rows: businesses.map((business) => rowOf(business, undefined, today)) };
    if (plain) return { kind: 'plain', rows: businesses.map((business) => rowOf(business, availability.get(business.id), today)) };

    const free: { row: SalonRowModel; at: number }[] = [];
    // A time first, then an unknown answer (it may still have one), then nothing within 14 days.
    const later: { row: SalonRowModel; at: number; order: number; rank: number }[] = [];
    businesses.forEach((business, order) => {
        const entry = availability.get(business.id);
        const row = rowOf(business, entry, today);
        if (entry && entry.nearest?.day === day && hasWorkingAnswer(entry)) {
            free.push({ row: { ...row, strip: stripOf(entry, day, today, now) }, at: startOf(entry) });
        } else {
            const rank = row.nearest.kind === 'time' ? 0 : row.nearest.kind === 'unknown' ? 1 : 2;
            later.push({ row, at: startOf(entry), order, rank });
        }
    });
    free.sort((a, b) => a.at - b.at);
    later.sort((a, b) => a.rank - b.rank || a.at - b.at || a.order - b.order);
    return { kind: 'split', free: free.map((item) => item.row), later: later.map((item) => item.row) };
}

/** The answers of several pages as one map by business id; null when none arrived. */
export function mergeAvailability(answers: readonly (AvailabilityAnswer | undefined)[]): Map<string, AvailabilityBusiness> | null {
    const map = new Map<string, AvailabilityBusiness>();
    let any = false;
    for (const answer of answers) {
        if (!answer) continue;
        any = true;
        for (const entry of answer.businesses) map.set(entry.bizId, entry);
    }
    return any ? map : null;
}
