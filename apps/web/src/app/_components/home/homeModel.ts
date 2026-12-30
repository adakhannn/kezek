/**
 * Home «Живые таблички» (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1): the pure part of the page. The rules the app follows too (days, the
 * order of the plates, their times) are in `@shared-client/homePlates`; here are the filters in the address and the links. No React, no fetch.
 */
import { parseHomeDay, type HomeDay, type HomeRow, type HomeSalon } from '@shared-client/homePlates';
import { isSpecialtySlug, type SpecialtySlug } from '@shared-client/rankings';

import type { AvailabilityResponse } from '@/lib/publicAvailability';
import { bookingAheadUntil } from '@/lib/viewerMemory';
import type { ClientQueueEntry } from '@/lib/walkInQueue/clientQueueModel';

export * from '@shared-client/homePlates';

/** The specialties of a salon page's tabs, in `specialties.sort` order (`other` never gets one, §3.1). */
export const HOME_TILE_SLUGS: readonly SpecialtySlug[] = ['hair', 'barber', 'nails', 'brows_lashes', 'cosmetology', 'massage', 'makeup'];

/** The day a link names, or null when it names none: then the page may open on tomorrow by itself (`opensOnTomorrow`). */
export function chosenHomeDay(value: string | null | undefined, now: Date = new Date()): HomeDay | null {
    const day = parseHomeDay(value, now);
    return day.kind === 'today' && (value ?? '').trim() !== 'today' ? null : day;
}

/** A chosen day as the `d` param. «Сегодня» is spelled out too: late in the evening the page by itself stands on tomorrow. */
export function homeDayParam(day: HomeDay): string {
    return day.kind === 'other' ? day.day : day.kind;
}

export function parseHomeSpecialty(...values: Array<string | null | undefined>): SpecialtySlug | null {
    for (const value of values) {
        const raw = (value ?? '').trim();
        if (raw && raw !== 'other' && isSpecialtySlug(raw)) return raw;
    }
    return null;
}

/** A category slug from the address; anything that cannot be one is no filter. */
export function parseHomeKind(value: string | null | undefined): string | null {
    const raw = (value ?? '').trim();
    return /^[a-z0-9][a-z0-9_-]{0,99}$/i.test(raw) ? raw : null;
}

/** `day` is the day the person chose; null while the page stands on its own. */
export type HomeFilters = { cat?: string | null; specialty?: string | null; day?: HomeDay | null; q?: string | null; page?: number };

/** `?page=N` brings pages 1…N together, so «Показать ещё» only adds plates; not more than this many. */
export const HOME_PAGES_TOGETHER = 5;

/** The home address with its filters: `cat` (kind of service), `s` (specialty of an old link), `d` (day), `q` (search), `page`. */
export function homeHref({ cat, specialty, day, q, page }: HomeFilters): string {
    const params = new URLSearchParams();
    if (cat) params.set('cat', cat);
    if (specialty) params.set('s', specialty);
    if (day) params.set('d', homeDayParam(day));
    const query = (q ?? '').trim();
    if (query) params.set('q', query);
    if (page && page > 1) params.set('page', String(page));
    const search = params.toString();
    return search ? `/?${search}` : '/';
}

/** The salon page link of a plate (direction §4.2): branch of the nearest time, the specialty, the day. */
export function salonRowHref(row: HomeRow, specialty: string | null, day: string): string {
    const params = new URLSearchParams();
    if (row.branch) params.set('branch', row.branch.id);
    if (specialty) params.set('s', specialty);
    const linkDay = row.time.kind === 'nearest' && row.time.day !== day ? row.time.day : day;
    params.set('d', linkDay);
    return `/b/${row.salon.slug}?${params.toString()}`;
}

export type AvailabilityQuery = { ids: readonly string[]; day: string; specialty: string | null; audience: string | null };

/** Sorted biz ids for the availability request (a stable CDN cache key). */
export function availabilityUrl({ ids, day, specialty, audience }: AvailabilityQuery): string | null {
    if (ids.length === 0) return null;
    const params = new URLSearchParams({ day, biz: [...ids].sort().join(',') });
    if (specialty) params.set('specialty', specialty);
    if (audience) params.set('audience', audience);
    return `/api/public/availability?${params.toString()}`;
}

/** The free time that comes with the page: for its day, and the places whose live queue takes people now. */
export type HomeTimes = { availability: AvailabilityResponse | null; queues: string[] };

/** Free time told longer ago than this is not shown; a page left open is read again when somebody comes back to it. */
export const HOME_TIMES_STALE_MS = 5 * 60_000;

export type HomeList = { ok: true; salons: HomeSalon[]; total: number } | { ok: false };

/** What hangs on the board until the present list has come with its times: the places of last time. */
export type HomeFirst = {
    salons: HomeSalon[];
    total: number;
    /** The free time told last for the day of the page: the plates hang in its order. */
    times: AvailabilityResponse | null;
    /** It was told a moment ago, so the time itself is shown too. */
    fresh: boolean;
};

/** The client's own visit, the first sign of the page: their place in a live queue or their nearest booking. */
export type HomeVisit =
    | { kind: 'queue'; entry: ClientQueueEntry; directions: string | null }
    | {
        kind: 'booking';
        id: string;
        /** `dayClosed`: confirmed, but the salon does not work on that day and is deciding what to do. */
        status: 'hold' | 'confirmed' | 'dayClosed';
        startAt: string;
        tz: string | null;
        place: string | null;
        master: string | null;
        address: string | null;
        directions: string | null;
        /** Made in this browser without an account: it can be taken off the page. */
        guest: boolean;
    };

/** The answer about the visit, or the promise of it; undefined when nobody could say. */
export type HomeVisitAnswer = HomeVisit | null | undefined | Promise<HomeVisit | null | undefined>;

export const homeVisitId = (visit: HomeVisit): string => (visit.kind === 'queue' ? visit.entry.id : visit.id);

const QUEUE_MS = 3 * 60 * 60_000;
/** Until when to expect this visit on the page again. How long a queue takes nobody knows, but not the whole day. */
export const homeVisitUntil = (visit: HomeVisit, now: number = Date.now()): number =>
    visit.kind === 'queue' ? now + QUEUE_MS : bookingAheadUntil(visit.startAt);
