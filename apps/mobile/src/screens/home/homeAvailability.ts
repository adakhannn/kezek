/*
 * Free time on the client's screens: the home, the map and the salon page (direction §3.3, §5.1, §5.2, §5.8).
 *
 * It comes only from package S (GET /api/public/availability), which reuses the time step's slot resolvers; no screen computes it another
 * way. The route is called without the Authorization header, so the CDN can keep one answer for everyone (docs/api/BOOKING_AND_CATALOG.md).
 */

import type { ClientAudience } from '@shared-client/audience';
import { localDayAndMinutes, type AvailabilityWindow, type HoursInterval } from '@shared-client/availability';
import type { ClosedDay } from '@shared-client/branchClosures';
import { HOME_CALENDAR_TZ, addCalendarDays } from '@shared-client/homePlates';
import { formatCalendarDayShort } from '@shared-client/visitFormat';

import type { Locale } from '../../i18n';
import { apiRequest } from '../../lib/api';

/** The specialties a page of a salon can be opened on, in the table's `sort` order; `other` is not one of them. */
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

/** At most this many businesses per request (S3 `biz`). */
export const AVAILABILITY_BIZ_LIMIT = 20;

/** GET /api/public/availability for up to 20 places on `day`. */
export async function fetchHomeAvailability({ day, bizIds, audience }: {
    day: string;
    bizIds: readonly string[];
    audience: ClientAudience | null;
}): Promise<AvailabilityAnswer> {
    const params = new URLSearchParams();
    params.set('day', day);
    params.set('biz', bizIds.slice(0, AVAILABILITY_BIZ_LIMIT).join(','));
    if (audience) params.set('audience', audience);
    const payload = await apiRequest<AvailabilityAnswer | { data?: AvailabilityAnswer } | null>(
        `/public/availability?${params.toString()}`,
        { skipAuth: true },
    );
    const answer = payload && 'data' in payload ? payload.data : payload as AvailabilityAnswer | null;
    if (!answer || !Array.isArray(answer.businesses)) throw new Error('Invalid availability response');
    return answer;
}

// ---------------------------------------------------------------------------------------------
// What a screen shows of it
// ---------------------------------------------------------------------------------------------

/**
 * A short date, the same text as the website: «Пт, 11 дек.» / «Жм, 11-декабрь» / «Fri, Dec 11» (the year is added outside the current
 * one). `lower` lowers the first letter except in English, as the website does under a nearest time.
 */
export function formatShortDay(
    day: string,
    locale: Locale,
    { lower = false, now = new Date() }: { lower?: boolean; now?: Date } = {},
): string {
    const text = formatCalendarDayShort(day, locale, now);
    return lower && locale !== 'en' ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

/** The nearest free time of a map row. */
export type NearestBlock =
    | { kind: 'time'; time: string; dayKind: 'today' | 'tomorrow' | 'date'; day: string }
    /** Nothing free within the lookahead. */
    | { kind: 'none' }
    /** Still loading or failed: the row shows no time (no spinner, no error). */
    | { kind: 'unknown' };

/** One nearest start (S3 `nearest.startAt`) in the salon's own day and time; null = nothing within 14 days, an unreadable one = unknown. */
export function nearestBlockAt(startAt: string | null, tz: string | null | undefined, today: string): NearestBlock {
    if (!startAt) return { kind: 'none' };
    const local = localDayAndMinutes(startAt, tz || HOME_CALENDAR_TZ);
    if (!local) return { kind: 'unknown' };
    const time = `${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}`;
    const dayKind = local.day === today ? 'today' : local.day === addCalendarDays(today, 1) ? 'tomorrow' : 'date';
    return { kind: 'time', time, dayKind, day: local.day };
}

export type StripData = { windowStart: number; cells: boolean[]; nowMinutes: number | null };

/** «0011…» → [false, false, true, true, …]. */
export function maskToCells(mask: string): boolean[] {
    return Array.from(mask, (char) => char === '1');
}
