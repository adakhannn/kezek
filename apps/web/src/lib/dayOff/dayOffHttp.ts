import type { DayOffSettings } from '@shared-client/dayOff';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { dayOffPicksEnabled } from './dayOffConfig';
import {
    mapClaimResult,
    mapKeepResult,
    mapLogPage,
    mapMasterBoard,
    mapProfileResult,
    mapReleaseResult,
    mapSettings,
    mapTeamBoard,
} from './dayOffMappers';
import {
    businessWeeks,
    callDayOff,
    isMonday,
    readBusinessTimeZone,
    readDayOffSettingsRow,
    type DayOffCallContext,
    type DayOffDb,
} from './dayOffService';

import { serverDayOffRu } from '@/app/_components/i18n/dictionaries/serverDayOff.ru';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { scheduleDayOffNotifications } from '@/lib/notifications/dayOffNotificationOutbox';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { getRouteParam } from '@/lib/routeParams';
import { localizeApiResponse } from '@/lib/serverMessages';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP boundary of the staff day-off picks (day-off CONTRACT §4). Gates in order: the deployment
 * (explicit schedules + DAY_OFF_PICKS_ENABLED, 503 before auth), then the business setting (403
 * day_off_disabled for master routes and manager writes; the manager board, log and settings stay
 * readable so the owner can turn it on). Masters: getStaffContextForRequest (cookie or Bearer, card from
 * X-Kezek-Staff-Id). Managers: getBizContextForManagers (current business). SQL checks the actor again.
 * Every answer is { ok, data | error } with Cache-Control: private, no-store.
 */

const m = serverDayOffRu;
export const DAY_OFF_CACHE_CONTROL = 'private, no-store';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A real calendar day as YYYY-MM-DD. */
const daySchema = z.string().regex(DATE).refine((value) => {
    const date = new Date(`${value}T12:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const uuid = z.string().regex(UUID);

const staffClaimSchema = z.object({ date: daySchema }).strict();
const managerClaimSchema = z.object({ staffId: uuid, date: daySchema, force: z.boolean().optional() }).strict();
const emptySchema = z.object({}).strict();
const settingsSchema = z.object({
    enabled: z.boolean().optional(),
    defaultMode: z.enum(['fixed', 'pick']).optional(),
    defaultQuota: z.number().int().min(0).max(7).optional(),
}).strict().refine((body) => Object.keys(body).length > 0);
const profileSchema = z.object({
    staffIds: z.array(uuid).min(1).max(200).refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length),
    mode: z.enum(['fixed', 'pick']).nullable().optional(),
    quotaPerWeek: z.number().int().min(0).max(7).nullable().optional(),
}).strict().refine((body) => 'mode' in body || 'quotaPerWeek' in body);
const weekQuerySchema = z.object({ weekStart: daySchema.optional() }).strict();
const logQuerySchema = z.object({
    weekStart: daySchema.optional(),
    before: z.string().regex(/^[1-9]\d{0,17}$/).optional(),
}).strict();

const unavailable = () => featureDisabledResponse(m['server.dayOff.unavailable']);
const invalid = (message: string = m['server.dayOff.invalid']) => createErrorResponse('validation', message, undefined, 400);
const disabled = () => createErrorResponse('day_off_disabled', m['server.dayOff.disabled'], undefined, 403);
const notFound = () => createErrorResponse('not_found', m['server.dayOff.notFound'], undefined, 404);
const failed = () => createErrorResponse('internal', m['server.dayOff.failed'], undefined, 500);

/** Settings of a business that never saved them (the column defaults of day_off_settings). */
export const DEFAULT_DAY_OFF_SETTINGS: DayOffSettings = { enabled: false, opensAt: '10:00', defaultMode: 'fixed', defaultQuota: 1 };

type RouteContext = unknown;
type Handler = (req: Request, context: RouteContext) => Promise<NextResponse>;

function db(): DayOffDb {
    return getServiceClient() as unknown as DayOffDb;
}

/**
 * A route handler: error handling and localized messages, the normal budget for writes, and
 * Cache-Control: private, no-store on every answer (the rate-limit refusal included).
 */
export function dayOffRoute(scope: string, routeId: string, handler: Handler, options: { write: boolean }) {
    return async (req: Request, context?: RouteContext): Promise<Response> => {
        const run = () => withErrorHandler(scope, () => handler(req, context));
        const response = options.write
            ? await withRateLimit(req, RateLimitConfigs.normal, run, routeId)
            : await localizeApiResponse(await run());
        response.headers.set('Cache-Control', DAY_OFF_CACHE_CONTROL);
        return response;
    };
}

function callContext(admin: DayOffDb, bizId: string, scope: string, extra: Partial<DayOffCallContext> = {}): DayOffCallContext {
    let zone: Promise<string> | undefined;
    return { scope, timeZone: () => (zone ??= readBusinessTimeZone(admin, bizId)), ...extra };
}

/** null = the business has the feature on; otherwise the answer (403 day_off_disabled or 500). */
async function businessGate(admin: DayOffDb, bizId: string): Promise<NextResponse | null> {
    const row = await readDayOffSettingsRow(admin, bizId);
    if (row === 'error') return failed();
    return row?.enabled === true ? null : disabled();
}

/** A JSON body parsed by `schema`; an empty body counts as {}. */
async function readBody<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.infer<T> | null> {
    let value: unknown = {};
    try {
        const text = await req.text();
        if (text.trim()) value = JSON.parse(text);
    } catch {
        return null;
    }
    const parsed = schema.safeParse(value);
    return parsed.success ? parsed.data : null;
}

function readQuery<T extends z.ZodTypeAny>(req: Request, schema: T): z.infer<T> | null {
    const params: Record<string, string> = {};
    let repeated = false;
    new URL(req.url).searchParams.forEach((value, key) => {
        if (key in params) repeated = true;
        params[key] = value;
    });
    if (repeated) return null;
    const parsed = schema.safeParse(params);
    return parsed.success ? parsed.data : null;
}

async function claimIdOf(context: RouteContext): Promise<string | null> {
    const id = await getRouteParam(context, 'id');
    return id && UUID.test(id) ? id.toLowerCase() : null;
}

// ---------------------------------------------------------------- master

/** GET /api/staff/me/days-off */
export async function runStaffDaysOffBoardHttp(req: Request): Promise<NextResponse> {
    const scope = 'StaffDaysOff';
    if (!dayOffPicksEnabled()) return unavailable();
    const staff = await getStaffContextForRequest(req, scope);
    const admin = db();
    const gate = await businessGate(admin, staff.bizId);
    if (gate) return gate;
    const result = await callDayOff(admin, 'day_off_board',
        { p_actor: staff.userId, p_biz: staff.bizId, p_staff: staff.staffId }, callContext(admin, staff.bizId, scope), mapMasterBoard);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** POST /api/staff/me/days-off { date } */
export async function runStaffDayOffClaimHttp(req: Request): Promise<NextResponse> {
    const scope = 'StaffDayOffClaim';
    if (!dayOffPicksEnabled()) return unavailable();
    const body = await readBody(req, staffClaimSchema);
    if (!body) return invalid();
    const staff = await getStaffContextForRequest(req, scope);
    const admin = db();
    const gate = await businessGate(admin, staff.bizId);
    if (gate) return gate;
    const result = await callDayOff(admin, 'claim_day_off', {
        p_actor: staff.userId, p_biz: staff.bizId, p_staff: staff.staffId, p_day: body.date, p_mode: 'self', p_force: false,
    }, callContext(admin, staff.bizId, scope, { retryStale: true }), mapClaimResult);
    if (!result.ok) return result.response;
    return NextResponse.json({ ok: true, data: result.data }, { status: result.data.repeat ? 200 : 201 });
}

/** POST /api/staff/me/days-off/[id]/cancel */
export async function runStaffDayOffCancelHttp(req: Request, context: RouteContext): Promise<NextResponse> {
    const scope = 'StaffDayOffCancel';
    if (!dayOffPicksEnabled()) return unavailable();
    const claimId = await claimIdOf(context);
    if (!claimId) return notFound();
    if (!await readBody(req, emptySchema)) return invalid();
    const staff = await getStaffContextForRequest(req, scope);
    const admin = db();
    const gate = await businessGate(admin, staff.bizId);
    if (gate) return gate;
    const result = await callDayOff(admin, 'cancel_day_off', {
        p_actor: staff.userId, p_biz: staff.bizId, p_staff: staff.staffId, p_claim: claimId,
    }, callContext(admin, staff.bizId, scope), mapReleaseResult);
    if (!result.ok) return result.response;
    scheduleDayOffNotifications();
    return createSuccessResponse(result.data);
}

// ---------------------------------------------------------------- manager

/** GET /api/dashboard/days-off?weekStart= (W-1 … W+1, default W+1) */
export async function runTeamDaysOffBoardHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardDaysOff';
    if (!dayOffPicksEnabled()) return unavailable();
    const query = readQuery(req, weekQuerySchema);
    if (!query) return invalid(m['server.dayOff.invalidWeekStart']);
    const manager = await getBizContextForManagers();
    const admin = db();
    const zone = await readBusinessTimeZone(admin, manager.bizId);
    const weeks = businessWeeks(zone);
    const weekStart = query.weekStart ?? weeks.next;
    if (!isMonday(weekStart) || weekStart < weeks.previous || weekStart > weeks.next) return invalid(m['server.dayOff.invalidWeekStart']);
    const result = await callDayOff(admin, 'day_off_team_board',
        { p_actor: manager.userId, p_biz: manager.bizId, p_week_start: weekStart },
        { scope, timeZone: async () => zone }, mapTeamBoard);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** POST /api/dashboard/days-off { staffId, date, force? } */
export async function runManagerDayOffClaimHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardDayOffAssign';
    if (!dayOffPicksEnabled()) return unavailable();
    const body = await readBody(req, managerClaimSchema);
    if (!body) return invalid();
    const manager = await getBizContextForManagers();
    const admin = db();
    const gate = await businessGate(admin, manager.bizId);
    if (gate) return gate;
    const result = await callDayOff(admin, 'claim_day_off', {
        p_actor: manager.userId, p_biz: manager.bizId, p_staff: body.staffId.toLowerCase(), p_day: body.date,
        p_mode: 'manager', p_force: body.force === true,
    }, callContext(admin, manager.bizId, scope, { retryStale: true }), mapClaimResult);
    if (!result.ok) return result.response;
    if (!result.data.repeat) scheduleDayOffNotifications();
    return NextResponse.json({ ok: true, data: result.data }, { status: result.data.repeat ? 200 : 201 });
}

async function managerClaimCommand<T>(
    req: Request, context: RouteContext, scope: string, rpc: 'release_day_off' | 'keep_day_off_over_rule', map: (value: unknown) => T,
): Promise<NextResponse> {
    if (!dayOffPicksEnabled()) return unavailable();
    const claimId = await claimIdOf(context);
    if (!claimId) return notFound();
    if (!await readBody(req, emptySchema)) return invalid();
    const manager = await getBizContextForManagers();
    const admin = db();
    const gate = await businessGate(admin, manager.bizId);
    if (gate) return gate;
    const result = await callDayOff(admin, rpc, { p_actor: manager.userId, p_biz: manager.bizId, p_claim: claimId },
        callContext(admin, manager.bizId, scope), map);
    if (!result.ok) return result.response;
    scheduleDayOffNotifications();
    return createSuccessResponse(result.data);
}

/** POST /api/dashboard/days-off/[id]/cancel */
export function runManagerDayOffReleaseHttp(req: Request, context: RouteContext): Promise<NextResponse> {
    return managerClaimCommand(req, context, 'DashboardDayOffRelease', 'release_day_off', mapReleaseResult);
}

/** POST /api/dashboard/days-off/[id]/keep */
export function runManagerDayOffKeepHttp(req: Request, context: RouteContext): Promise<NextResponse> {
    return managerClaimCommand(req, context, 'DashboardDayOffKeep', 'keep_day_off_over_rule', mapKeepResult);
}

/** GET /api/dashboard/days-off/log?weekStart=&before= (weekStart a Monday, default W+1) */
export async function runDayOffLogHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardDayOffLog';
    if (!dayOffPicksEnabled()) return unavailable();
    const query = readQuery(req, logQuerySchema);
    if (!query) return invalid(m['server.dayOff.invalidWeekStart']);
    const manager = await getBizContextForManagers();
    const admin = db();
    let weekStart = query.weekStart;
    if (!weekStart) weekStart = businessWeeks(await readBusinessTimeZone(admin, manager.bizId)).next;
    if (!isMonday(weekStart)) return invalid(m['server.dayOff.invalidWeekStart']);
    const result = await callDayOff(admin, 'day_off_log_page', {
        p_actor: manager.userId, p_biz: manager.bizId, p_week_start: weekStart,
        p_before_id: query.before ? Number(query.before) : null, p_limit: 50,
    }, callContext(admin, manager.bizId, scope), mapLogPage);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** GET /api/dashboard/days-off/settings */
export async function runDayOffSettingsHttp(): Promise<NextResponse> {
    if (!dayOffPicksEnabled()) return unavailable();
    const manager = await getBizContextForManagers();
    const row = await readDayOffSettingsRow(db(), manager.bizId);
    if (row === 'error') return failed();
    return createSuccessResponse(row ? mapSettings(row) : DEFAULT_DAY_OFF_SETTINGS);
}

/** PUT /api/dashboard/days-off/settings { enabled?, defaultMode?, defaultQuota? } */
export async function runDayOffSettingsUpdateHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardDayOffSettings';
    if (!dayOffPicksEnabled()) return unavailable();
    const body = await readBody(req, settingsSchema);
    if (!body) return invalid(m['server.dayOff.invalidProfile']);
    const manager = await getBizContextForManagers();
    const mismatch = businessMismatchResponse(req, manager.bizId);
    if (mismatch) return mismatch;
    const admin = db();
    const result = await callDayOff(admin, 'update_day_off_settings', {
        p_actor: manager.userId, p_biz: manager.bizId, p_enabled: body.enabled ?? null,
        p_default_mode: body.defaultMode ?? null, p_default_quota: body.defaultQuota ?? null,
    }, callContext(admin, manager.bizId, scope), mapSettings);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** PUT /api/dashboard/days-off/profile { staffIds, mode?, quotaPerWeek? } (a missing key = unchanged, null = default) */
export async function runDayOffProfileHttp(req: Request): Promise<NextResponse> {
    const scope = 'DashboardDayOffProfile';
    if (!dayOffPicksEnabled()) return unavailable();
    const body = await readBody(req, profileSchema);
    if (!body) return invalid(m['server.dayOff.invalidProfile']);
    const manager = await getBizContextForManagers();
    const admin = db();
    const gate = await businessGate(admin, manager.bizId);
    if (gate) return gate;
    const result = await callDayOff(admin, 'set_day_off_profile', {
        p_actor: manager.userId, p_biz: manager.bizId, p_staff_ids: body.staffIds.map((id) => id.toLowerCase()),
        p_set_mode: 'mode' in body, p_mode: body.mode ?? null,
        p_set_quota: 'quotaPerWeek' in body, p_quota: body.quotaPerWeek ?? null,
    }, callContext(admin, manager.bizId, scope), mapProfileResult);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}
