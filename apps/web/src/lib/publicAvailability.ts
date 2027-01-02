import { BOOKING_HORIZON_DAYS } from '@core-domain/booking';
import { isClientAudience, type ClientAudience } from '@shared-client/audience';
import {
    AVAILABILITY_CELL_MIN,
    AVAILABILITY_LOOKAHEAD_DAYS,
    availabilityWindowFromHours,
    buildAvailabilityMask,
    hoursWithoutBreaks,
    localDayAndMinutes,
    type AvailabilityWindow,
    type HoursInterval,
} from '@shared-client/availability';
import { closureOn, type ClosedDay } from '@shared-client/branchClosures';
import { businessLocalDate, isSupportedPromotionType, validatePromotionTypeParams } from '@shared-client/promotions';
import { isSpecialtySlug, type SpecialtySlug } from '@shared-client/rankings';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { logWarn } from '@/lib/log';
import { readClosuresAhead } from '@/lib/scheduling/branchClosuresPublic';
import type { DbQueryClient, DbRpcClient } from '@/lib/supabaseTypes';

/**
 * Free time for client direction C «Ритм» (docs/design/CLIENT_REDESIGN_PLAN.md, package S3/S4;
 * contract: docs/api/BOOKING_AND_CATALOG.md). Every start comes from public.get_public_branch_times_v1,
 * which calls the time step's own slot resolvers, so home, the salon page and the day ribbon never show a
 * time the booking flow would not offer. Computed as an anonymous visitor (the SQL function ignores the
 * caller), so answers are the same for everyone and can be cached by the CDN.
 */

/** The «today» of the day checks: the catalogue is in Kyrgyzstan (plan S3). */
export const AVAILABILITY_CALENDAR_TZ = 'Asia/Bishkek';
export const AVAILABILITY_MAX_BUSINESSES = 20;
export const AVAILABILITY_MAX_SERVICES = 20;
/** Branches per business on a `biz` request (the first by name); the salon page asks per branch. */
export const AVAILABILITY_BRANCHES_PER_BUSINESS = 5;
/** Guard for one branch's SQL call; a slower branch answers `unavailable`, the rest still returns. */
export const AVAILABILITY_BRANCH_TIMEOUT_MS = 3000;
/** Parallel SQL calls per request (PostgREST keeps a pool of about 10 connections). */
export const AVAILABILITY_CONCURRENCY = 8;
/**
 * The day ribbon splits its days into this many parallel SQL calls (each day is independent). A day is up to 97 rows
 * (every 15 minutes and the marker) and PostgREST cuts an answer at 1000 without an error: never more than 10 days a call.
 */
export const AVAILABILITY_DAYS_PARALLEL = 4;

export const AVAILABILITY_CACHE_CONTROL = 'public, s-maxage=60, stale-while-revalidate=120';
export const AVAILABILITY_DAYS_CACHE_CONTROL = 'public, s-maxage=30, stale-while-revalidate=60';

export const AVAILABILITY_MESSAGES = {
    dayInvalid: serverBookingRu['server.booking.availabilityDayInvalid'],
    targetInvalid: serverBookingRu['server.booking.availabilityTargetInvalid'],
    queryInvalid: serverBookingRu['server.booking.availabilityQueryInvalid'],
    servicesInvalid: serverBookingRu['server.booking.availabilityServicesInvalid'],
    daysInvalid: serverBookingRu['server.booking.availabilityDaysInvalid'],
    notFound: serverBookingRu['server.booking.availabilityNotFound'],
    unavailable: serverBookingRu['server.booking.availabilityUnavailable'],
    loadFailed: serverBookingRu['server.booking.availabilityLoadFailed'],
} as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/i;

export type AvailabilityFailure =
    | { ok: false; status: 400; error: 'validation' | 'invalid_specialty' | 'invalid_audience'; message: string }
    | { ok: false; status: 404; error: 'not_found'; message: string }
    | { ok: false; status: 503; error: 'service_unavailable'; message: string; reported: boolean }
    | { ok: false; status: 500; error: 'internal'; message: string; cause: unknown };

const invalid = (message: string, error: 'validation' | 'invalid_specialty' | 'invalid_audience' = 'validation'): AvailabilityFailure =>
    ({ ok: false, status: 400, error, message });

// ---------- days ----------

/** «YYYY-MM-DD» + n days (calendar arithmetic, no time zone involved). */
export function addDays(day: string, days: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** A real calendar date «YYYY-MM-DD». */
export function isCalendarDay(value: string): boolean {
    return DAY_RE.test(value) && addDays(value, 0) === value;
}

/** Weekday of a calendar day, 0 = Sunday (branch_working_hours.day_of_week, `extract(dow …)`). */
export function weekdayOf(day: string): number {
    return new Date(`${day}T00:00:00Z`).getUTCDay();
}

export function todayInCalendarTz(now: Date): string {
    return localDayAndMinutes(now, AVAILABILITY_CALENDAR_TZ)?.day ?? now.toISOString().slice(0, 10);
}

/** Whether `day` is today … today + 13 in Asia/Bishkek. */
function isWithinLookahead(day: string, today: string): boolean {
    return day >= today && day <= addDays(today, AVAILABILITY_LOOKAHEAD_DAYS - 1);
}

function isUuid(value: string): boolean {
    return UUID_RE.test(value);
}

/** Repeated (`?service=a&service=b`) or comma-separated ids, trimmed and de-duplicated. */
function idList(values: string[]): string[] {
    return [...new Set(values.flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean))];
}

// ---------- query parsing ----------

export type AvailabilityQuery = {
    day: string;
    bizIds: string[] | null;
    slug: string | null;
    branchId: string | null;
    specialty: SpecialtySlug | null;
    audience: ClientAudience | null;
    serviceIds: string[] | null;
    staffId: string | null;
};

export function parseAvailabilityQuery(params: URLSearchParams, now: Date): { ok: true; query: AvailabilityQuery } | AvailabilityFailure {
    const day = (params.get('day') ?? '').trim();
    if (!isCalendarDay(day) || !isWithinLookahead(day, todayInCalendarTz(now))) return invalid(AVAILABILITY_MESSAGES.dayInvalid);

    const bizRaw = params.get('biz');
    const slugRaw = (params.get('slug') ?? '').trim();
    const bizIds = bizRaw === null ? null : idList([bizRaw]);
    if ((bizIds === null) === !slugRaw) return invalid(AVAILABILITY_MESSAGES.targetInvalid);
    if (bizIds && (bizIds.length < 1 || bizIds.length > AVAILABILITY_MAX_BUSINESSES || !bizIds.every(isUuid))) {
        return invalid(AVAILABILITY_MESSAGES.targetInvalid);
    }
    if (slugRaw && !SLUG_RE.test(slugRaw)) return invalid(AVAILABILITY_MESSAGES.targetInvalid);

    const branchId = (params.get('branch') ?? '').trim() || null;
    const staffId = (params.get('staff') ?? '').trim() || null;
    if ((branchId && !isUuid(branchId)) || (staffId && !isUuid(staffId))) return invalid(AVAILABILITY_MESSAGES.queryInvalid);
    // A master belongs to one salon.
    if (staffId && !slugRaw) return invalid(AVAILABILITY_MESSAGES.queryInvalid);

    const specialtyRaw = (params.get('specialty') ?? '').trim();
    if (specialtyRaw && !isSpecialtySlug(specialtyRaw)) return invalid(specialtyInvalidMessage(), 'invalid_specialty');
    const audienceRaw = (params.get('audience') ?? '').trim();
    if (audienceRaw && !isClientAudience(audienceRaw)) return invalid(audienceInvalidMessage(), 'invalid_audience');

    const serviceIds = params.getAll('service').length ? idList(params.getAll('service')) : null;
    if (serviceIds) {
        if (serviceIds.length < 1 || serviceIds.length > AVAILABILITY_MAX_SERVICES || !serviceIds.every(isUuid) || !slugRaw || !branchId) {
            return invalid(AVAILABILITY_MESSAGES.servicesInvalid);
        }
    }

    return {
        ok: true,
        query: {
            day,
            bizIds,
            slug: slugRaw || null,
            branchId,
            specialty: specialtyRaw ? (specialtyRaw as SpecialtySlug) : null,
            audience: audienceRaw ? (audienceRaw as ClientAudience) : null,
            serviceIds,
            staffId,
        },
    };
}

export type AvailabilityDaysQuery = {
    branchId: string;
    serviceIds: string[];
    staffId: string | null;
    from: string;
    days: number;
};

export function parseAvailabilityDaysQuery(params: URLSearchParams, now: Date): { ok: true; query: AvailabilityDaysQuery } | AvailabilityFailure {
    const branchId = (params.get('branch') ?? '').trim();
    const staffId = (params.get('staff') ?? '').trim() || null;
    if (!isUuid(branchId) || (staffId && !isUuid(staffId))) return invalid(AVAILABILITY_MESSAGES.queryInvalid);
    const serviceIds = idList(params.getAll('service'));
    if (serviceIds.length < 1 || serviceIds.length > AVAILABILITY_MAX_SERVICES || !serviceIds.every(isUuid)) {
        return invalid(AVAILABILITY_MESSAGES.servicesInvalid);
    }
    const today = todayInCalendarTz(now);
    const from = (params.get('from') ?? '').trim() || today;
    const daysRaw = (params.get('days') ?? '').trim();
    const days = daysRaw ? Number(daysRaw) : AVAILABILITY_LOOKAHEAD_DAYS;
    if (!isCalendarDay(from) || from < today || from > addDays(today, BOOKING_HORIZON_DAYS) || !Number.isInteger(days) || days < 1 || days > AVAILABILITY_LOOKAHEAD_DAYS) {
        return invalid(AVAILABILITY_MESSAGES.daysInvalid);
    }
    return { ok: true, query: { branchId, serviceIds, staffId, from, days } };
}

const specialtyInvalidMessage = () => serverCommonRu['server.common.specialtyInvalid'];
const audienceInvalidMessage = () => serverCommonRu['server.common.audienceInvalid'];

// ---------- the SQL call ----------

/** A free start, once per day whoever is free then; `start_at` null marks a day someone works. */
type StartRow = { day: string; start_at: string | null };
type StartsArgs = {
    branchId: string;
    from: string;
    days: number;
    serviceIds?: string[] | null;
    specialty?: string | null;
    audience?: string | null;
    staffId?: string | null;
    stopAtFirst?: boolean;
};
type StartsResult =
    | { ok: true; rows: StartRow[] }
    | { ok: false; kind: 'missing' | 'invalid' | 'failed'; error: unknown };

type RpcError = { code?: string; message?: string } | null;

/** The function is not deployed yet (PostgREST schema cache or PostgreSQL). */
export function isMissingFunctionError(error: RpcError): boolean {
    return error?.code === 'PGRST202' || error?.code === '42883';
}

async function callBranchStarts(db: DbRpcClient, args: StartsArgs, timeoutMs: number): Promise<StartsResult> {
    const rpcArgs: {
        p_branch_id: string; p_from: string; p_days: number; p_service_ids?: string[]; p_specialty?: string;
        p_audience?: string; p_staff_id?: string; p_stop_at_first?: boolean;
    } = { p_branch_id: args.branchId, p_from: args.from, p_days: args.days };
    if (args.serviceIds?.length) rpcArgs.p_service_ids = args.serviceIds;
    if (args.specialty) rpcArgs.p_specialty = args.specialty;
    if (args.audience) rpcArgs.p_audience = args.audience;
    if (args.staffId) rpcArgs.p_staff_id = args.staffId;
    if (args.stopAtFirst) rpcArgs.p_stop_at_first = true;
    try {
        const { data, error } = await db.rpc('get_public_branch_times_v1', rpcArgs).abortSignal(AbortSignal.timeout(timeoutMs));
        if (error) {
            if (isMissingFunctionError(error)) return { ok: false, kind: 'missing', error };
            if (error.code === '22023' || /INVALID_AVAILABILITY_INPUT/.test(error.message ?? '')) return { ok: false, kind: 'invalid', error };
            return { ok: false, kind: 'failed', error };
        }
        return { ok: true, rows: (Array.isArray(data) ? data : []) as StartRow[] };
    } catch (error) {
        return { ok: false, kind: 'failed', error };
    }
}

/** Runs `task` over `items` with at most `limit` in flight, keeping the order. */
async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
    const results = new Array<R>(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const index = next;
            next += 1;
            results[index] = await task(items[index]);
        }
    });
    await Promise.all(workers);
    return results;
}

function parseHours(value: unknown): HoursInterval[] {
    if (!Array.isArray(value)) return [];
    return value
        .filter((item): item is { start: string; end: string } =>
            !!item && typeof item === 'object' && typeof (item as { start?: unknown }).start === 'string'
            && typeof (item as { end?: unknown }).end === 'string')
        .map((item) => ({ start: item.start, end: item.end }))
        .sort((a, b) => a.start.localeCompare(b.start));
}

// ---------- GET /api/public/availability ----------

export type NearestStart = { day: string; startAt: string };
export type BranchAvailability = (
    | {
          branchId: string;
          status: 'ok';
          hours: HoursInterval[];
          window: AvailabilityWindow;
          cellMin: number;
          mask: string;
          freeCount: number;
          nearest: NearestStart | null;
      }
    | { branchId: string; status: 'unavailable'; hours: HoursInterval[]; window: AvailabilityWindow })
    /** Promotions fix pack R12: this branch has a promotion a client can get today (optional, additive). */
    & { hasPromotion?: boolean }
    /** Only on a day the branch is closed for (a holiday, a repair): until when and the salon's words. `hours` is then empty (additive). */
    & { closure?: ClosedDay };

export type BusinessAvailability = {
    bizId: string;
    tz: string;
    hasPromotion: boolean;
    nearest: (NearestStart & { branchId: string }) | null;
    branches: BranchAvailability[];
};

export type AvailabilityResponse = { day: string; generatedAt: string; businesses: BusinessAvailability[] };

type BusinessRow = { id: string; tz: string | null };
type BranchRow = { id: string; biz_id: string; name: string | null };

export async function loadPublicAvailability({
    db,
    query,
    now = new Date(),
    timeoutMs = AVAILABILITY_BRANCH_TIMEOUT_MS,
}: {
    /** Service-role client: table reads are scoped here (approved businesses, active branches). */
    db: DbQueryClient;
    query: AvailabilityQuery;
    now?: Date;
    timeoutMs?: number;
}): Promise<{ ok: true; data: AvailabilityResponse } | AvailabilityFailure> {
    const readBranches = (bizIds: string[]) => db.from('branches').select('id, biz_id, name')
        .in('biz_id', bizIds).eq('is_active', true).order('name', { ascending: true }).order('id', { ascending: true });
    // Every step waits for the database once more, and after a quiet while each of them is slow (B-105): what is known is asked together.
    const [businessesRead, branchesAhead] = await Promise.all([
        query.slug
            ? db.from('businesses').select('id, tz').eq('slug', query.slug).eq('is_approved', true).limit(1)
            : db.from('businesses').select('id, tz').in('id', query.bizIds ?? []).eq('is_approved', true),
        query.bizIds ? readBranches(query.bizIds) : null,
    ]);
    if (businessesRead.error) return { ok: false, status: 500, error: 'internal', message: AVAILABILITY_MESSAGES.loadFailed, cause: businessesRead.error };
    const found = (businessesRead.data ?? []) as BusinessRow[];
    // The answer keeps the order of `biz`; unknown or unapproved ids are left out.
    const businesses = query.bizIds
        ? query.bizIds.map((id) => found.find((row) => row.id === id)).filter((row): row is BusinessRow => !!row)
        : found;
    if (query.slug && !businesses.length) return { ok: false, status: 404, error: 'not_found', message: AVAILABILITY_MESSAGES.notFound };
    if (!businesses.length) return { ok: true, data: { day: query.day, generatedAt: now.toISOString(), businesses: [] } };

    const bizIds = businesses.map((row) => row.id);
    const branchesRead = branchesAhead ?? await readBranches(bizIds);
    if (branchesRead.error) return { ok: false, status: 500, error: 'internal', message: AVAILABILITY_MESSAGES.loadFailed, cause: branchesRead.error };
    // Asked beside the businesses, the branches of an unapproved one are among them.
    const activeBranches = ((branchesRead.data ?? []) as BranchRow[]).filter((branch) => bizIds.includes(branch.biz_id));
    if (query.branchId && !activeBranches.some((branch) => branch.id === query.branchId)) {
        return { ok: false, status: 404, error: 'not_found', message: AVAILABILITY_MESSAGES.notFound };
    }

    const branchesByBiz = new Map<string, BranchRow[]>();
    for (const branch of activeBranches) {
        if (query.branchId && branch.id !== query.branchId) continue;
        const list = branchesByBiz.get(branch.biz_id) ?? [];
        if (list.length < AVAILABILITY_BRANCHES_PER_BUSINESS) list.push(branch);
        branchesByBiz.set(branch.biz_id, list);
    }
    const jobs = [...branchesByBiz.values()].flat();
    const branchIds = jobs.map((branch) => branch.id);

    const today = todayInCalendarTz(now);
    const lookaheadDays = Math.min(AVAILABILITY_LOOKAHEAD_DAYS, 1 + daysBetween(query.day, addDays(today, AVAILABILITY_LOOKAHEAD_DAYS - 1)));
    const [hoursRead, promotionsRead, closures, results] = await Promise.all([
        branchIds.length
            ? db.from('branch_working_hours').select('branch_id, intervals, breaks').in('branch_id', branchIds).eq('day_of_week', weekdayOf(query.day))
            : Promise.resolve({ data: [], error: null }),
        db.from('branch_promotions').select('biz_id, branch_id, promotion_type, params, valid_from, valid_to').in('biz_id', bizIds).eq('is_active', true),
        readClosuresAhead(db, branchIds, query.day),
        mapLimit(jobs, AVAILABILITY_CONCURRENCY, (branch) => callBranchStarts(db, {
            branchId: branch.id,
            from: query.day,
            days: Math.max(1, lookaheadDays),
            serviceIds: query.serviceIds,
            specialty: query.specialty,
            audience: query.audience,
            staffId: query.staffId,
            stopAtFirst: true,
        }, timeoutMs)),
    ]);
    if (hoursRead.error) return { ok: false, status: 500, error: 'internal', message: AVAILABILITY_MESSAGES.loadFailed, cause: hoursRead.error };
    const hoursByBranch = new Map<string, HoursInterval[]>();
    for (const row of (hoursRead.data ?? []) as Array<{ branch_id: string; intervals: unknown; breaks?: unknown }>) {
        hoursByBranch.set(row.branch_id, hoursWithoutBreaks(parseHours(row.intervals), parseHours(row.breaks)));
    }
    // A failed promotions read only hides the flag.
    if (promotionsRead.error) logWarn('PublicAvailability', 'Promotions read failed', promotionsRead.error);
    const activeBranchIds = new Set(activeBranches.map((branch) => branch.id));
    // R1/R6/R12: only the two supported types with valid params, on the business-local day, per branch.
    const bizTz = new Map(businesses.map((row) => [row.id, resolveBusinessTimeZone(row.tz)]));
    const promoBranches = new Set(
        ((promotionsRead.error ? [] : promotionsRead.data ?? []) as Array<{ biz_id: string; branch_id: string; promotion_type: string; params: unknown; valid_from: string | null; valid_to: string | null }>)
            .filter((row) => {
                if (!activeBranchIds.has(row.branch_id) || !isSupportedPromotionType(row.promotion_type)) return false;
                if (validatePromotionTypeParams(row.promotion_type, row.params)) return false;
                const localDay = businessLocalDate(bizTz.get(row.biz_id) ?? AVAILABILITY_CALENDAR_TZ, now);
                return (!row.valid_from || row.valid_from <= localDay) && (!row.valid_to || row.valid_to >= localDay);
            })
            .map((row) => row.branch_id),
    );
    const promoBiz = new Set(activeBranches.filter((branch) => promoBranches.has(branch.id)).map((branch) => branch.biz_id));

    const tzByBiz = new Map(businesses.map((row) => [row.id, resolveBusinessTimeZone(row.tz)]));
    if (results.some((result) => !result.ok && result.kind === 'missing')) {
        return { ok: false, status: 503, error: 'service_unavailable', message: AVAILABILITY_MESSAGES.unavailable, reported: false };
    }
    const invalidResult = results.find((result) => !result.ok && result.kind === 'invalid');
    if (invalidResult && (query.serviceIds || query.specialty)) {
        return query.serviceIds
            ? invalid(AVAILABILITY_MESSAGES.servicesInvalid)
            : invalid(specialtyInvalidMessage(), 'invalid_specialty');
    }

    const resultByBranch = new Map(jobs.map((branch, index) => [branch.id, results[index]]));
    const out: BusinessAvailability[] = businesses.map((business) => {
        const tz = tzByBiz.get(business.id) ?? AVAILABILITY_CALENDAR_TZ;
        const branches: BranchAvailability[] = (branchesByBiz.get(business.id) ?? []).map((branch) => {
            const closed = closureOn(closures[branch.id], query.day);
            // Apps that do not know `closure` then say «Сегодня выходной», not «Открыто до 20:00».
            const hours = closed ? [] : hoursByBranch.get(branch.id) ?? [];
            const closure = closed ? { closure: closed } : {};
            const window = availabilityWindowFromHours(hours);
            const result = resultByBranch.get(branch.id);
            if (!result || !result.ok) {
                if (result && !result.ok) {
                    logWarn('PublicAvailability', 'Branch availability failed', { branchId: branch.id, kind: result.kind, error: result.error });
                }
                return { branchId: branch.id, status: 'unavailable', hours, window, hasPromotion: promoBranches.has(branch.id), ...closure };
            }
            const starts = result.rows.filter((row) => row.start_at).map((row) => ({ day: row.day, startAt: normalizeInstant(row.start_at as string) }));
            const dayStarts = starts.filter((start) => start.day === query.day).map((start) => start.startAt);
            const first = starts.reduce<NearestStart | null>((best, start) => (!best || start.startAt < best.startAt ? start : best), null);
            return {
                branchId: branch.id,
                status: 'ok',
                hours,
                window,
                cellMin: AVAILABILITY_CELL_MIN,
                mask: buildAvailabilityMask(dayStarts, window, query.day, tz),
                freeCount: dayStarts.length,
                nearest: first,
                hasPromotion: promoBranches.has(branch.id),
                ...closure,
            };
        });
        const nearest = branches.reduce<BusinessAvailability['nearest']>((best, branch) => {
            if (branch.status !== 'ok' || !branch.nearest) return best;
            return !best || branch.nearest.startAt < best.startAt ? { branchId: branch.branchId, ...branch.nearest } : best;
        }, null);
        return { bizId: business.id, tz, hasPromotion: promoBiz.has(business.id), nearest, branches };
    });

    return { ok: true, data: { day: query.day, generatedAt: now.toISOString(), businesses: out } };
}

function daysBetween(from: string, to: string): number {
    return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** PostgREST answers «2026-12-09T08:00:00+00:00»; the contract uses «…Z». */
function normalizeInstant(value: string): string {
    const time = Date.parse(value);
    return Number.isNaN(time) ? value : new Date(time).toISOString().replace('.000Z', 'Z');
}

// ---------- GET /api/public/availability/days ----------

export type AvailabilityDay = {
    day: string;
    state: 'open' | 'full' | 'off';
    count: number;
    firstStartAt: string | null;
    window: AvailabilityWindow | null;
    /** Only on a day the branch is closed for, with state 'off' (additive: installed apps know the three states). */
    closure?: ClosedDay;
};

export type AvailabilityDaysResponse = { branchId: string; tz: string; generatedAt: string; days: AvailabilityDay[] };

export async function loadPublicAvailabilityDays({
    db,
    query,
    now = new Date(),
    timeoutMs = AVAILABILITY_BRANCH_TIMEOUT_MS,
}: {
    db: DbQueryClient;
    query: AvailabilityDaysQuery;
    now?: Date;
    timeoutMs?: number;
}): Promise<{ ok: true; data: AvailabilityDaysResponse } | AvailabilityFailure> {
    const branchRead = await db.from('branches').select('id, biz_id').eq('id', query.branchId).eq('is_active', true).limit(1);
    if (branchRead.error) return { ok: false, status: 500, error: 'internal', message: AVAILABILITY_MESSAGES.loadFailed, cause: branchRead.error };
    const branch = (branchRead.data ?? [])[0] as { id: string; biz_id: string } | undefined;
    if (!branch) return { ok: false, status: 404, error: 'not_found', message: AVAILABILITY_MESSAGES.notFound };
    const [businessRead, hoursRead] = await Promise.all([
        db.from('businesses').select('id, tz').eq('id', branch.biz_id).eq('is_approved', true).limit(1),
        db.from('branch_working_hours').select('day_of_week, intervals').eq('branch_id', branch.id),
    ]);
    if (businessRead.error || hoursRead.error) {
        return { ok: false, status: 500, error: 'internal', message: AVAILABILITY_MESSAGES.loadFailed, cause: businessRead.error ?? hoursRead.error };
    }
    const business = (businessRead.data ?? [])[0] as BusinessRow | undefined;
    if (!business) return { ok: false, status: 404, error: 'not_found', message: AVAILABILITY_MESSAGES.notFound };
    const hoursByWeekday = new Map<number, HoursInterval[]>();
    for (const row of (hoursRead.data ?? []) as Array<{ day_of_week: number; intervals: unknown }>) {
        hoursByWeekday.set(Number(row.day_of_week), parseHours(row.intervals));
    }

    // Days are independent: a few parallel calls answer the 14-day ribbon in about a quarter of the time.
    const chunkSize = Math.ceil(query.days / Math.min(AVAILABILITY_DAYS_PARALLEL, query.days));
    const chunks: Array<{ from: string; days: number }> = [];
    for (let offset = 0; offset < query.days; offset += chunkSize) {
        chunks.push({ from: addDays(query.from, offset), days: Math.min(chunkSize, query.days - offset) });
    }
    const closuresRead = readClosuresAhead(db, [branch.id], query.from);
    const parts = await Promise.all(chunks.map((chunk) => callBranchStarts(db, {
        branchId: branch.id,
        from: chunk.from,
        days: chunk.days,
        serviceIds: query.serviceIds,
        staffId: query.staffId,
    }, timeoutMs)));
    const failed = parts.find((part) => !part.ok);
    const result: StartsResult = failed ?? { ok: true, rows: parts.flatMap((part) => (part.ok ? part.rows : [])) };
    if (!result.ok) {
        if (result.kind === 'missing') return { ok: false, status: 503, error: 'service_unavailable', message: AVAILABILITY_MESSAGES.unavailable, reported: false };
        if (result.kind === 'invalid') return invalid(AVAILABILITY_MESSAGES.servicesInvalid);
        logWarn('PublicAvailability', 'Day ribbon availability failed', { branchId: branch.id, error: result.error });
        return { ok: false, status: 503, error: 'service_unavailable', message: AVAILABILITY_MESSAGES.loadFailed, reported: true };
    }

    const closures = (await closuresRead)[branch.id];
    const days: AvailabilityDay[] = [];
    for (let index = 0; index < query.days; index += 1) {
        const day = addDays(query.from, index);
        const rows = result.rows.filter((row) => row.day === day);
        const starts = rows.filter((row) => row.start_at).map((row) => normalizeInstant(row.start_at as string)).sort();
        const works = rows.some((row) => !row.start_at);
        const state: AvailabilityDay['state'] = starts.length ? 'open' : works ? 'full' : 'off';
        const closed = state === 'off' ? closureOn(closures, day) : null;
        days.push({
            day,
            state,
            count: starts.length,
            firstStartAt: starts[0] ?? null,
            window: state === 'off' ? null : availabilityWindowFromHours(hoursByWeekday.get(weekdayOf(day))),
            ...(closed ? { closure: closed } : {}),
        });
    }
    return {
        ok: true,
        data: { branchId: branch.id, tz: resolveBusinessTimeZone(business.tz), generatedAt: now.toISOString(), days },
    };
}
