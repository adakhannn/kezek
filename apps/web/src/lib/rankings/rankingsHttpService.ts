import { isRankingPeriodKind, isValidPeriodStart } from '@shared-client/rankings';
import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse, DATABASE_FAILURE_MESSAGES, reportDatabaseError } from '@/lib/apiErrorHandler';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { computeStaffRankings, notifyNewRankingPlaces, runStaffRankingsCron } from '@/lib/rankings/rankingComputeService';
import { readOwnerRankingState, readStaffRankingState, setStaffRankingConsent } from '@/lib/rankings/rankingPlacesService';
import { isBusinessInOpenRankingCity, readOpenRankingCities } from '@/lib/rankings/rankingsOpen';
import { parseRankingTopQuery, readRankingPeriods, readRankingTop } from '@/lib/rankings/rankingsReadService';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP layer of the master rankings (docs/RATINGS_V2.md §3, contracts in docs/api/BOOKING_AND_CATALOG.md,
 * BUSINESS_WORKFLOWS.md, ADMIN_API.md and AUTH_AND_INTEGRATIONS.md). Every read and write uses the
 * service role after its own access check: the ranking tables are closed to client sessions.
 */

type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string; message: string };

function respond<T>(result: Result<T>, headers?: Record<string, string>): NextResponse {
    if (!result.ok) return createErrorResponse(result.error, result.message, undefined, result.status);
    const response = createSuccessResponse(result.data);
    for (const [name, value] of Object.entries(headers ?? {})) response.headers.set(name, value);
    return response;
}

async function jsonBody(req: Request): Promise<unknown> {
    try {
        return await req.json();
    } catch {
        return undefined;
    }
}

// Snapshots are frozen: a public answer may be cached by the CDN for a while.
const PUBLIC_CACHE = { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' };

/** GET /api/rankings?period=month|year&start=YYYY-MM-01&city=osh|bishkek|other&specialty=<slug> */
export async function runRankingTopHttp(req: Request): Promise<NextResponse> {
    const query = parseRankingTopQuery(new URL(req.url).searchParams);
    if (!query.ok) return respond(query);
    return respond(await readRankingTop(getServiceClient(), query.data), PUBLIC_CACHE);
}

/**
 * GET /api/rankings/periods, with `rankingsOpen` and `openCities` (audit P2): whether some city has a public
 * ranking yet, and which. The app hides its entries to the top without it, as the site hides /top.
 */
export async function runRankingPeriodsHttp(): Promise<NextResponse> {
    const [periods, openCities] = await Promise.all([readRankingPeriods(getServiceClient()), readOpenRankingCities()]);
    if (!periods.ok) return respond(periods);
    return respond({ ok: true, data: { ...periods.data, rankingsOpen: openCities.length > 0, openCities } }, PUBLIC_CACHE);
}

const consentSchema = z.object({ optIn: z.boolean() }).strict();

/**
 * Adds `rankingsOpen` (audit P2): the business has an active branch in a city with a public ranking.
 * False → the cabinets hide the ranking card and its /top link.
 */
async function withRankingsOpen<T extends object>(admin: ReturnType<typeof getServiceClient>, bizId: string, result: Result<T>): Promise<Result<T & { rankingsOpen: boolean }>> {
    if (!result.ok) return result;
    return { ok: true, data: { ...result.data, rankingsOpen: await isBusinessInOpenRankingCity(admin, bizId) } };
}

/** GET /api/staff/ranking-consent: the master's consent, the business opt-out, the master's places and rankingsOpen. */
export async function runStaffRankingStateHttp(req: Request): Promise<NextResponse> {
    const context = await getStaffContextForRequest(req, 'StaffRankingConsent');
    const admin = getServiceClient();
    return respond(await withRankingsOpen(admin, context.bizId, await readStaffRankingState(admin, context.staffId, context.bizId)));
}

/** POST /api/staff/ranking-consent { optIn }: the master about themself (cookie or Bearer). */
export async function runStaffRankingConsentHttp(req: Request): Promise<NextResponse> {
    const parsed = consentSchema.safeParse(await jsonBody(req));
    if (!parsed.success) {
        return createErrorResponse('validation', serverCommonRu['server.common.rankingConsentInvalid'], undefined, 400);
    }
    const context = await getStaffContextForRequest(req, 'StaffRankingConsent');
    return respond(await setStaffRankingConsent(getServiceClient(), context.staffId, context.bizId, parsed.data.optIn));
}

/** GET /api/dashboard/rankings: the owner's (manager's) block, the business's masters in the rankings, rankingsOpen. */
export async function runOwnerRankingsHttp(): Promise<NextResponse> {
    const { bizId } = await getBizContextForManagers();
    const admin = getServiceClient();
    return respond(await withRankingsOpen(admin, bizId, await readOwnerRankingState(admin, bizId)));
}

/** GET /api/cron/staff-rankings: the last finished month and year, computed once and frozen. */
export async function runStaffRankingsCronHttp(req: Request): Promise<NextResponse> {
    if (!isAuthorizedCronRequest(req, process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET)) {
        return createErrorResponse('auth', serverCommonRu['server.common.notAuthorized'], undefined, 401);
    }
    return trackCronExecution('staff-rankings', async () => {
        const result = await runStaffRankingsCron(getServiceClient(), new Date());
        if (!result.ok) return createErrorResponse('internal', serverCommonRu['server.common.internalError'], undefined, 500);
        return createSuccessResponse(result.data);
    });
}

const configSchema = z.object({
    month_min_reviews: z.number().int().min(1).max(1000),
    year_min_reviews: z.number().int().min(1).max(10000),
    min_participants: z.number().int().min(1).max(1000),
    top_size: z.number().int().min(1).max(10),
    prior_weight: z.number().gt(0).max(100),
    /** Weight of the smoothed returning-client share in the score (0 = reviews only). */
    returning_weight: z.number().min(0).max(0.5),
    /** First day the rankings count (owner decision: 2026-12-01); earlier periods are not computed without force. */
    starts_from: z.string().regex(/^\d{4}-\d{2}-01$/),
}).partial().strict().refine((value) => Object.keys(value).length > 0);

const computeSchema = z.object({
    period: z.string(),
    start: z.string(),
    force: z.boolean().optional(),
}).strict();

const CONFIG_COLUMNS = 'month_min_reviews,year_min_reviews,min_participants,top_size,prior_weight,returning_weight,starts_from,updated_at,updated_by';

/** GET /admin/api/rankings: the configuration and the computed periods with their groups. */
export async function runAdminRankingsHttp(): Promise<NextResponse> {
    const access = await requireCurrentSuperAdmin();
    if (!access.ok) return access.response;
    const admin = getServiceClient();
    const [config, periods] = await Promise.all([
        admin.from('ranking_config').select(CONFIG_COLUMNS).maybeSingle(),
        readRankingPeriods(admin),
    ]);
    if (config.error) {
        return createErrorResponse('internal', reportDatabaseError('AdminRankings', config.error, DATABASE_FAILURE_MESSAGES.load), undefined, 500);
    }
    if (!periods.ok) return respond(periods);
    return createSuccessResponse({ config: config.data, periods: periods.data.periods });
}

/** POST /admin/api/rankings/config { month_min_reviews?, year_min_reviews?, min_participants?, top_size?, prior_weight?, returning_weight?, starts_from? } */
export async function runAdminRankingConfigHttp(req: Request): Promise<NextResponse> {
    const access = await requireCurrentSuperAdmin();
    if (!access.ok) return access.response;
    const parsed = configSchema.safeParse(await jsonBody(req));
    if (!parsed.success) {
        return createErrorResponse('validation', serverCommonRu['server.common.validationError'], { field: parsed.error.issues[0]?.path.join('.') || 'body' }, 400);
    }
    const { data, error } = await getServiceClient()
        .from('ranking_config')
        .update({ ...parsed.data, updated_at: new Date().toISOString(), updated_by: access.user.id })
        .eq('id', true)
        .select(CONFIG_COLUMNS)
        .maybeSingle();
    if (error) return createErrorResponse('internal', reportDatabaseError('AdminRankingConfig', error, DATABASE_FAILURE_MESSAGES.save), undefined, 500);
    return createSuccessResponse({ config: data });
}

/**
 * POST /admin/api/rankings/compute { period, start, force? }: computes a finished period; an existing
 * snapshot stays frozen unless force (the explicit recompute), then masters of new places are notified.
 */
export async function runAdminRankingComputeHttp(req: Request): Promise<NextResponse> {
    const access = await requireCurrentSuperAdmin();
    if (!access.ok) return access.response;
    const parsed = computeSchema.safeParse(await jsonBody(req));
    if (!parsed.success || !isRankingPeriodKind(parsed.data.period) || !isValidPeriodStart(parsed.data.period, parsed.data.start)) {
        return createErrorResponse('invalid_period', serverCommonRu['server.common.rankingPeriodInvalid'], undefined, 400);
    }
    const { period, start, force } = parsed.data;
    const admin = getServiceClient();
    const computed = await computeStaffRankings(admin, period, start, { force: force === true, actorId: access.user.id });
    if (!computed.ok) return respond(computed);
    const notified = computed.data.status === 'computed' ? await notifyNewRankingPlaces(admin, period, start) : null;
    return createSuccessResponse({ ...computed.data, notified: notified && notified.ok ? notified.data : null });
}
