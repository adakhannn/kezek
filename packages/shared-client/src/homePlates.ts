/**
 * «Живые таблички», the home page of the website and the home screen of the app (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1): the rules
 * both follow. Which days there are and on which one the list stands, in what order the plates hang, and what a plate knows about free
 * time. No React, no requests.
 */
import { AVAILABILITY_LOOKAHEAD_DAYS, localDayAndMinutes } from './availability';

/** Home days are Asia/Bishkek dates (direction §3.2), not the device zone. */
export const HOME_CALENDAR_TZ = 'Asia/Bishkek';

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

/** `today`, `tomorrow` or a date within the 14 days; anything else is today. */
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

/** The day the list stands on by itself: today, or tomorrow when today is over everywhere (`opensOnTomorrow`). */
export function ownHomeDay(tomorrow: boolean, today: string): HomeDay {
    return tomorrow ? { kind: 'tomorrow', day: addCalendarDays(today, 1) } : { kind: 'today', day: today };
}

/** The field also holds a whole phrase for the booking chat; the search of the catalogue reads its first 100 characters. */
export const HOME_SEARCH_MAX = 200;

// ---------- places and plates ----------

export type HomeBranch = { id: string; name: string | null; address: string | null };

/** A kind of service: a category of the catalogue with its Russian name (`categoryName` gives the other languages). */
export type HomeKind = { slug: string; name: string };

export type HomeSalon = {
    id: string;
    slug: string;
    name: string;
    address: string | null;
    /** What the place does: its first category; null when it has none with a name. */
    kind: HomeKind | null;
    review_avg: number | null;
    review_count: number;
    logo_url?: string | null;
    cover_url?: string | null;
    /** Clients may join its live queue themselves; whether somebody takes people from it right now is told apart. */
    liveQueue: boolean;
    branches: HomeBranch[];
};

/** What the page says only while it is true. */
export type HomeFacts = {
    /** Some place lets clients join its live queue themselves. */
    queueExists: boolean;
    /** The tariffs have not started: a business pays nothing. */
    free: boolean;
};

/** One page of the app's home screen (GET /api/mobile/home); the website reads the same without this answer. */
export type MobileHomeDto = {
    /** How many places the filters leave, over all pages. */
    total: number;
    salons: HomeSalon[];
    /** The places of this page whose live queue takes people at this moment. */
    queues: string[];
    kinds: HomeKind[];
    facts: HomeFacts;
};

/** One catalogue page = one availability request (package S answers up to 20 places). */
export const HOME_PAGE_SIZE = 20;
/** «Показать ещё» adds as many plates as are seen at first. */
export const HOME_PLATES_STEP = 7;
/** So few are simply all shown. */
const HOME_PLATES_ALL = 12;

export function firstPlates(total: number): number {
    return total <= HOME_PLATES_ALL ? HOME_PLATES_ALL : HOME_PLATES_STEP;
}

/** What a plate reads of the free times of its place (GET /api/public/availability). */
export type PlateTimes = {
    bizId: string;
    tz: string;
    hasPromotion: boolean;
    nearest: { branchId: string; day: string; startAt: string } | null;
    branches: ReadonlyArray<{ branchId: string; status: 'ok' | 'unavailable'; hasPromotion?: boolean }>;
};
export type PlateTimesAnswer = { day: string; businesses: readonly PlateTimes[] };

/** What one plate shows about free time. */
export type SalonTime =
    /** Not known: not loaded yet, or failed for this place. */
    | { kind: 'unknown' }
    /** Nothing free in 14 days: «Нет мест на 2 недели». */
    | { kind: 'none' }
    | { kind: 'nearest'; branchId: string; day: string; startAt: string; tz: string };

export type HomeRow = {
    salon: HomeSalon;
    time: SalonTime;
    hasPromotion: boolean;
    /** The branch the plate speaks for (the nearest time's, else the first). */
    branch: HomeBranch | null;
    /** One of its branches is among the client's favorites. */
    favorite: boolean;
};

export function salonTime(availability: PlateTimes | undefined): SalonTime {
    if (!availability) return { kind: 'unknown' };
    const nearest = availability.nearest;
    if (!nearest) {
        // A failed branch may hide free time: do not claim «no places».
        return availability.branches.some((branch) => branch.status !== 'ok') || availability.branches.length === 0
            ? { kind: 'unknown' }
            : { kind: 'none' };
    }
    return { kind: 'nearest', branchId: nearest.branchId, day: nearest.day, startAt: nearest.startAt, tz: availability.tz };
}

export function homeRow(salon: HomeSalon, availability: PlateTimes | undefined, favorites: ReadonlySet<string> = new Set()): HomeRow {
    const time = salonTime(availability);
    const branch = (time.kind === 'nearest' ? salon.branches.find((item) => item.id === time.branchId) : null)
        ?? salon.branches[0] ?? null;
    // R12: the badge belongs to the branch the plate speaks for, not to any branch of the business.
    const branchAvailability = branch ? availability?.branches.find((item) => item.branchId === branch.id) : undefined;
    return {
        salon,
        time,
        hasPromotion: Boolean(branchAvailability?.hasPromotion ?? availability?.hasPromotion),
        branch,
        favorite: salon.branches.some((item) => favorites.has(item.id)),
    };
}

/** 0: a known time, 1: not known, 2: nothing in 14 days. */
function timeRank(row: HomeRow): number {
    if (row.time.kind === 'nearest') return 0;
    return row.time.kind === 'unknown' ? 1 : 2;
}

/** The items by catalogue pages. */
export function byPage<T>(items: readonly T[]): T[][] {
    const pages: T[][] = [];
    for (let from = 0; from < items.length; from += HOME_PAGE_SIZE) pages.push(items.slice(from, from + HOME_PAGE_SIZE));
    return pages;
}

/**
 * The plates in their order: the client's favorites first, then by the nearest free start (those of the chosen day come first by
 * themselves), then places whose time is not known, then those with nothing in 14 days. Ties, and a list without any times, keep the
 * order of the catalogue. Every catalogue page is ordered by itself: «Показать ещё» adds plates at the end and moves none above it.
 */
export function homeRows(salons: readonly HomeSalon[], response: PlateTimesAnswer | null, favorites?: ReadonlySet<string>): HomeRow[] {
    const byId = new Map(response?.businesses.map((item) => [item.bizId, item]));
    const startOf = (row: HomeRow) => (row.time.kind === 'nearest' ? Date.parse(row.time.startAt) : 0);
    return byPage(salons).flatMap((page) => page
        .map((salon) => homeRow(salon, byId.get(salon.id), favorites))
        // A stable sort: ties stay as they came.
        .sort((a, b) => Number(b.favorite) - Number(a.favorite) || timeRank(a) - timeRank(b) || startOf(a) - startOf(b)));
}

/** Every branch of the answer was read: only then «ничего нет» is known and not guessed. */
function isWhole(response: PlateTimesAnswer): boolean {
    return response.businesses.every((item) => item.branches.every((branch) => branch.status === 'ok'));
}

/** Late in the evening today is over everywhere: the page opens on tomorrow by itself, with the same answer (its nearest times are tomorrow's). */
export function opensOnTomorrow(response: PlateTimesAnswer | null, today: string): boolean {
    if (!response || response.day !== today || !isWhole(response)) return false;
    const days = new Set(response.businesses.map((item) => item.nearest?.day));
    return !days.has(today) && days.has(addCalendarDays(today, 1));
}

/** The line above the plates: why there is no time on the chosen day, or that the page went on to tomorrow. */
export type HomeDayNote = 'tomorrowInstead' | 'noneToday' | 'noneThatDay' | null;

export function homeDayNote({ response, shownDay, chosen, today }: {
    response: PlateTimesAnswer | null;
    shownDay: string;
    /** The day the person chose; null while the page stands on its own. */
    chosen: HomeDay | null;
    today: string;
}): HomeDayNote {
    if (!response || !isWhole(response)) return null;
    const nearest = response.businesses.map((item) => item.nearest?.day).filter((day): day is string => Boolean(day));
    if (nearest.length === 0) return null;
    if (nearest.includes(shownDay)) return !chosen && shownDay !== today ? 'tomorrowInstead' : null;
    return shownDay === today ? 'noneToday' : 'noneThatDay';
}

/** Which word goes under the nearest time: «сегодня», «завтра» or a short date. */
export function nearestDayKind(nearestDay: string, now: Date = new Date()): 'today' | 'tomorrow' | 'date' {
    const today = homeToday(now);
    if (nearestDay === today) return 'today';
    return nearestDay === addCalendarDays(today, 1) ? 'tomorrow' : 'date';
}

/** Several answers for one day as one; a page that failed leaves its places without a time. Null when none has come. */
export function joinAvailability<T extends PlateTimesAnswer>(parts: ReadonlyArray<T | null | undefined>): T | null {
    const known = parts.filter((part): part is T => part !== null && part !== undefined);
    if (known.length === 0) return null;
    return { ...known[0], businesses: known.flatMap((part) => [...part.businesses]) };
}
