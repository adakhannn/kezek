/**
 * Home of client direction C «Ритм» (docs/design/CLIENT_DESIGN_DIRECTION.md §3.1–§3.4, §5.1): the pure
 * part — which day is chosen, how salons split into «Свободно …» and «Позже», the nearest-time label and
 * the row link. No React, no fetch, so the same rules are easy to test and to mirror in the app (M2).
 */
import {
    AVAILABILITY_LOOKAHEAD_DAYS,
    localDayAndMinutes,
} from '@shared-client/availability';
import { isSpecialtySlug, type SpecialtySlug } from '@shared-client/rankings';

import type { AvailabilityResponse, BranchAvailability, BusinessAvailability } from '@/lib/publicAvailability';

/** Home days are Asia/Bishkek dates (direction §3.2), not the device zone. */
export const HOME_CALENDAR_TZ = 'Asia/Bishkek';

/** Specialties that can be a tile, in `specialties.sort` order (`other` never gets one, §3.1). */
export const HOME_TILE_SLUGS: readonly SpecialtySlug[] = ['hair', 'barber', 'nails', 'brows_lashes', 'cosmetology', 'massage', 'makeup'];

export type HomeDayKind = 'today' | 'tomorrow' | 'other';
export type HomeDay = { kind: HomeDayKind; day: string };

/** «YYYY-MM-DD» + n days (calendar arithmetic). */
export function addCalendarDays(day: string, days: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

export function homeToday(now: Date = new Date()): string {
    return localDayAndMinutes(now, HOME_CALENDAR_TZ)?.day ?? now.toISOString().slice(0, 10);
}

/** The 14 selectable days: today … today + 13. */
export function homeDays(now: Date = new Date()): string[] {
    const today = homeToday(now);
    return Array.from({ length: AVAILABILITY_LOOKAHEAD_DAYS }, (_, index) => addCalendarDays(today, index));
}

/** `?d=today|tomorrow|YYYY-MM-DD`; anything else (or a day outside the 14) is today. */
export function parseHomeDay(value: string | null | undefined, now: Date = new Date()): HomeDay {
    const today = homeToday(now);
    const tomorrow = addCalendarDays(today, 1);
    const raw = (value ?? '').trim();
    if (raw === 'tomorrow' || raw === tomorrow) return { kind: 'tomorrow', day: tomorrow };
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw) && addCalendarDays(raw, 0) === raw && raw > tomorrow
        && raw <= addCalendarDays(today, AVAILABILITY_LOOKAHEAD_DAYS - 1)) {
        return { kind: 'other', day: raw };
    }
    return { kind: 'today', day: today };
}

/** A day as the `d` param: nothing for today, `tomorrow`, or the date. */
export function homeDayParam(day: HomeDay): string | null {
    if (day.kind === 'today') return null;
    return day.kind === 'tomorrow' ? 'tomorrow' : day.day;
}

/** A chosen calendar day as a HomeDay. */
export function homeDayOf(day: string, now: Date = new Date()): HomeDay {
    return parseHomeDay(day, now);
}

export function parseHomeSpecialty(...values: Array<string | null | undefined>): SpecialtySlug | null {
    for (const value of values) {
        const raw = (value ?? '').trim();
        if (raw && raw !== 'other' && isSpecialtySlug(raw)) return raw;
    }
    return null;
}

/** The home URL with its filters: `s` (tile), `d` (day), `q` (search). */
export function homeHref({ specialty, day, q }: { specialty?: string | null; day?: HomeDay | null; q?: string | null }): string {
    const params = new URLSearchParams();
    if (specialty) params.set('s', specialty);
    const d = day ? homeDayParam(day) : null;
    if (d) params.set('d', d);
    const query = (q ?? '').trim();
    if (query) params.set('q', query);
    const search = params.toString();
    return search ? `/?${search}` : '/';
}

// ---------- salons and sections ----------

export type HomeBranch = { id: string; name: string | null; address: string | null };

export type HomeSalon = {
    id: string;
    slug: string;
    name: string;
    address: string | null;
    review_avg: number | null;
    review_count: number;
    logo_url?: string | null;
    cover_url?: string | null;
    branches: HomeBranch[];
};

/** What one row shows about free time. */
export type SalonTime =
    /** Availability not loaded (yet) or failed for this salon: no nearest block, no strip. */
    | { kind: 'unknown' }
    /** Nothing free in 14 days: «Нет мест на 2 недели». */
    | { kind: 'none' }
    | {
          kind: 'nearest';
          branchId: string;
          day: string;
          startAt: string;
          tz: string;
          /** The branch's strip for the chosen day, only when it has free time that day. */
          strip: Extract<BranchAvailability, { status: 'ok' }> | null;
      };

export type HomeRow = {
    salon: HomeSalon;
    time: SalonTime;
    hasPromotion: boolean;
    /** The branch the row speaks for (the nearest time's, else the first). */
    branch: HomeBranch | null;
};

export function salonTime(availability: BusinessAvailability | undefined, day: string): SalonTime {
    if (!availability) return { kind: 'unknown' };
    const nearest = availability.nearest;
    if (!nearest) {
        // A failed branch may hide free time: do not claim «no places».
        return availability.branches.some((branch) => branch.status !== 'ok') || availability.branches.length === 0
            ? { kind: 'unknown' }
            : { kind: 'none' };
    }
    const branch = availability.branches.find((item) => item.branchId === nearest.branchId);
    const strip = branch && branch.status === 'ok' && nearest.day === day && branch.freeCount > 0 ? branch : null;
    return { kind: 'nearest', branchId: nearest.branchId, day: nearest.day, startAt: nearest.startAt, tz: availability.tz, strip };
}

export function homeRow(salon: HomeSalon, availability: BusinessAvailability | undefined, day: string): HomeRow {
    const time = salonTime(availability, day);
    const branch = (time.kind === 'nearest' ? salon.branches.find((item) => item.id === time.branchId) : null)
        ?? salon.branches[0] ?? null;
    // R12: the badge belongs to the branch the row speaks for, not to any branch of the business.
    const branchAvailability = branch ? availability?.branches.find((item) => item.branchId === branch.id) : undefined;
    return { salon, time, hasPromotion: Boolean(branchAvailability?.hasPromotion ?? availability?.hasPromotion), branch };
}

export type HomeSections =
    /** Availability answered: rows split by the chosen day. */
    | { kind: 'split'; free: HomeRow[]; later: HomeRow[] }
    /** Availability failed as a whole: one list in catalogue order, no times. */
    | { kind: 'plain'; rows: HomeRow[] };

function laterRank(row: HomeRow): number {
    if (row.time.kind === 'nearest') return 0;
    return row.time.kind === 'unknown' ? 1 : 2;
}

/**
 * Splits the loaded catalogue page (≤ 20 salons) into «Свободно {день}» — a free start on `day`, earliest
 * first — and «Позже»: by the nearest start, then salons without an answer, then those with nothing in
 * 14 days. Ties keep the catalogue order.
 */
export function splitHomeSections(
    salons: readonly HomeSalon[],
    response: AvailabilityResponse | null,
    day: string,
): HomeSections {
    if (!response) return { kind: 'plain', rows: salons.map((salon) => homeRow(salon, undefined, day)) };
    const byId = new Map(response.businesses.map((item) => [item.bizId, item]));
    const rows = salons.map((salon, index) => ({ row: homeRow(salon, byId.get(salon.id), day), index }));
    const startOf = (row: HomeRow) => (row.time.kind === 'nearest' ? Date.parse(row.time.startAt) : Number.POSITIVE_INFINITY);
    const free = rows.filter(({ row }) => row.time.kind === 'nearest' && row.time.day === day);
    const later = rows.filter((item) => !free.includes(item));
    free.sort((a, b) => startOf(a.row) - startOf(b.row) || a.index - b.index);
    later.sort((a, b) => laterRank(a.row) - laterRank(b.row) || startOf(a.row) - startOf(b.row) || a.index - b.index);
    return { kind: 'split', free: free.map((item) => item.row), later: later.map((item) => item.row) };
}

/** The salon page link of a row (direction §4.2): branch of the nearest time, the tile, the day. */
export function salonRowHref(row: HomeRow, specialty: string | null, day: string): string {
    const params = new URLSearchParams();
    if (row.branch) params.set('branch', row.branch.id);
    if (specialty) params.set('s', specialty);
    const linkDay = row.time.kind === 'nearest' && row.time.day !== day ? row.time.day : day;
    params.set('d', linkDay);
    return `/b/${row.salon.slug}?${params.toString()}`;
}

/** Which word goes under the nearest time: «сегодня», «завтра» or a short date. */
export function nearestDayKind(nearestDay: string, now: Date = new Date()): 'today' | 'tomorrow' | 'date' {
    const today = homeToday(now);
    if (nearestDay === today) return 'today';
    return nearestDay === addCalendarDays(today, 1) ? 'tomorrow' : 'date';
}

/** Sorted biz ids for the availability request (a stable CDN cache key). */
export function availabilityUrl({ ids, day, specialty, audience }: {
    ids: readonly string[];
    day: string;
    specialty: string | null;
    audience: string | null;
}): string | null {
    if (ids.length === 0) return null;
    const params = new URLSearchParams({ day, biz: [...ids].sort().join(',') });
    if (specialty) params.set('specialty', specialty);
    if (audience) params.set('audience', audience);
    return `/api/public/availability?${params.toString()}`;
}

// ---------- recent searches (device only) ----------

export const RECENT_SEARCHES_KEY = 'kezek_recent_searches';
export const RECENT_SEARCHES_MAX = 5;

/** The new query first, no duplicates (case-insensitive), at most five. */
export function pushRecentSearch(list: readonly string[], query: string): string[] {
    const value = query.trim();
    if (!value) return [...list].slice(0, RECENT_SEARCHES_MAX);
    const rest = list.filter((item) => item.toLowerCase() !== value.toLowerCase());
    return [value, ...rest].slice(0, RECENT_SEARCHES_MAX);
}
