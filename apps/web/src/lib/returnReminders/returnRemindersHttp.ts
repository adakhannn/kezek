import {
    RETURN_REMINDER_MODES,
    RETURN_REMINDER_OPT_OUT_SCOPES,
    isReturnReminderDays,
    isReturnReminderToken,
    type ReturnReminderMode,
    type ReturnReminderOptOutScope,
    type ReturnReminderRebook,
    type ReturnReminderView,
} from '@shared-client/returnReminders';
import type { NextResponse } from 'next/server';

import { hashReturnReminderToken } from './returnReminderToken';
import { returnRemindersEnabled } from './returnRemindersConfig';
import {
    mapBusinessReturnReminderRow,
    mapReturnReminderOptOut,
    mapReturnReminderPage,
    mapReturnReminderSettings,
    mapReturnReminderStats,
    mapReturnRemindersAccount,
    mapServiceGroupReturnReminder,
} from './returnRemindersMappers';
import { callReturnReminder, returnReminderReadFailed, type ReturnReminderDb, type ReturnReminderResult } from './returnRemindersService';

import { serverReturnRemindersRu } from '@/app/_components/i18n/dictionaries/serverReturnReminders.ru';
import { createErrorResponse, createSuccessResponse, featureDisabledResponse, withErrorHandler } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';
import { readRebookCatalog } from '@/lib/rebookCandidates';
import { businessPagePath, resolveRebookPreset } from '@/lib/rebookPreset';
import { createRequestSupabaseClient } from '@/lib/requestAuthContext';
import { getRouteParam } from '@/lib/routeParams';
import { localizeApiResponse } from '@/lib/serverMessages';
import { createSupabaseAnonClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';
import type { DbClient } from '@/lib/supabaseTypes';

/**
 * HTTP boundary of return reminders (docs/RETURN_REMINDERS.md, return reminders CONTRACT §3B). Gate:
 * RETURN_REMINDERS_ENABLED (503 service_unavailable before auth, so an anonymous probe also learns «off»).
 * Managers: getBizContextForManagers (current business). Clients: the web session cookie or the app's Bearer token.
 * Links: no session, the token is the proof and travels only in the JSON body. Every answer is { ok, data | error }
 * with Cache-Control: private, no-store; writes use the normal limiter, the link routes the public one.
 */

const m = serverReturnRemindersRu;
export const RETURN_REMINDERS_CACHE_CONTROL = 'private, no-store';
export const RETURN_REMINDERS_RETRY_AFTER_SECONDS = '5';
/** The owner's numbers cover the last 30 days. */
export const RETURN_REMINDER_STATS_DAYS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const unavailable = () => featureDisabledResponse(m['server.returnReminders.unavailable']);
const invalid = () => createErrorResponse('validation', m['server.returnReminders.invalid'], undefined, 400);
const invalidDays = () => createErrorResponse('validation', m['server.returnReminders.days'], undefined, 400);
const unauthorized = () => createErrorResponse('unauthorized', m['server.returnReminders.unauthorized'], undefined, 401);

type RouteContext = unknown;
type Handler = (req: Request, context: RouteContext) => Promise<NextResponse>;
type Limit = 'none' | 'normal' | 'public';

function db(): ReturnReminderDb {
    return getServiceClient() as unknown as ReturnReminderDb;
}

/**
 * A route handler: error handling and localized messages, the limiter, and Cache-Control: private, no-store on
 * every answer (the rate-limit refusal included); a 503 carries Retry-After.
 */
export function returnRemindersRoute(scope: string, routeId: string, handler: Handler, options: { limit: Limit }) {
    return async (req: Request, context?: RouteContext): Promise<Response> => {
        const run = () => withErrorHandler(scope, () => handler(req, context));
        const response = options.limit === 'none'
            ? await localizeApiResponse(await run())
            : await withRateLimit(req, options.limit === 'public' ? RateLimitConfigs.public : RateLimitConfigs.normal, run, routeId);
        response.headers.set('Cache-Control', RETURN_REMINDERS_CACHE_CONTROL);
        if (response.status === 503 && !response.headers.has('Retry-After')) response.headers.set('Retry-After', RETURN_REMINDERS_RETRY_AFTER_SECONDS);
        return response;
    };
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
    try {
        const body: unknown = await req.json();
        return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
    } catch {
        return null;
    }
}

/** The signed-in client (cookie or Bearer), or null. */
async function clientId(req: Request): Promise<string | null> {
    const supabase = await createRequestSupabaseClient(req);
    const { data, error } = await supabase.auth.getUser();
    return error ? null : data.user?.id ?? null;
}

// ---------------------------------------------------------------- owner

type BusinessRowReader = (bizId: string) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;

function readBusinessRow(bizId: string) {
    return getServiceClient()
        .from('businesses')
        .select('return_reminders_enabled,return_reminders_default_days')
        .eq('id', bizId)
        .maybeSingle();
}

/** GET /api/dashboard/return-reminders → { settings, stats } */
export async function runDashboardReturnRemindersHttp(req: Request, readRow: BusinessRowReader = readBusinessRow): Promise<NextResponse> {
    if (!returnRemindersEnabled()) return unavailable();
    const { bizId } = await getBizContextForManagers();
    const mismatch = businessMismatchResponse(req, bizId);
    if (mismatch) return mismatch;
    const [row, stats] = await Promise.all([
        readRow(bizId),
        callReturnReminder(db(), 'return_reminder_stats', { p_biz: bizId, p_days: RETURN_REMINDER_STATS_DAYS }, 'DashboardReturnReminders', mapReturnReminderStats),
    ]);
    if (row.error || !row.data) return returnReminderReadFailed('DashboardReturnReminders', row.error ?? null);
    if (!stats.ok) return stats.response;
    let settings;
    try {
        settings = mapBusinessReturnReminderRow(row.data);
    } catch {
        return returnReminderReadFailed('DashboardReturnReminders', null);
    }
    return createSuccessResponse({ settings, stats: stats.data });
}

/** PUT /api/dashboard/return-reminders { enabled?, defaultDays? } → { settings } */
export async function runDashboardReturnRemindersUpdateHttp(req: Request): Promise<NextResponse> {
    if (!returnRemindersEnabled()) return unavailable();
    const body = await readJson(req);
    if (!body) return invalid();
    if ('enabled' in body && typeof body.enabled !== 'boolean') return invalid();
    const setDefault = 'defaultDays' in body;
    if (setDefault && body.defaultDays !== null && !isReturnReminderDays(body.defaultDays)) return invalidDays();
    const { bizId } = await getBizContextForManagers();
    const mismatch = businessMismatchResponse(req, bizId);
    if (mismatch) return mismatch;
    const result = await callReturnReminder(db(), 'update_return_reminder_settings', {
        p_biz: bizId,
        p_enabled: typeof body.enabled === 'boolean' ? body.enabled : null,
        p_default_days: setDefault ? body.defaultDays : null,
        p_set_default: setDefault,
    }, 'DashboardReturnRemindersUpdate', mapReturnReminderSettings);
    if (!result.ok) return result.response;
    return createSuccessResponse({ settings: result.data });
}

/** PUT /api/dashboard/services/[id]/return-reminder { mode, days? } → { returnReminder, updated } (whole group) */
export async function runServiceReturnReminderHttp(req: Request, context: RouteContext): Promise<NextResponse> {
    if (!returnRemindersEnabled()) return unavailable();
    const serviceId = await getRouteParam(context, 'id');
    if (!serviceId || !UUID.test(serviceId)) return invalid();
    const body = await readJson(req);
    if (!body || typeof body.mode !== 'string' || !(RETURN_REMINDER_MODES as readonly string[]).includes(body.mode)) return invalid();
    const mode = body.mode as ReturnReminderMode;
    const daysGiven = body.days !== undefined && body.days !== null;
    if (mode === 'days' && !isReturnReminderDays(body.days)) return invalidDays();
    if (mode !== 'days' && daysGiven) return invalid();
    const { bizId } = await getBizContextForManagers();
    const result = await callReturnReminder(db(), 'set_service_group_return_reminder', {
        p_biz: bizId, p_service: serviceId.toLowerCase(), p_mode: mode, p_days: mode === 'days' ? body.days : null,
    }, 'ServiceReturnReminder', mapServiceGroupReturnReminder);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

// ---------------------------------------------------------------- client profile

/** GET /api/me/return-reminders → { enabled } */
export async function runMeReturnRemindersHttp(req: Request): Promise<NextResponse> {
    if (!returnRemindersEnabled()) return unavailable();
    const client = await clientId(req);
    if (!client) return unauthorized();
    const result = await callReturnReminder(db(), 'return_reminders_account', { p_client: client }, 'MeReturnReminders', mapReturnRemindersAccount);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** PUT /api/me/return-reminders { enabled } → { enabled } */
export async function runMeReturnRemindersUpdateHttp(req: Request): Promise<NextResponse> {
    if (!returnRemindersEnabled()) return unavailable();
    const body = await readJson(req);
    if (!body || typeof body.enabled !== 'boolean') return invalid();
    const client = await clientId(req);
    if (!client) return unauthorized();
    const result = await callReturnReminder(db(), 'set_return_reminders_account', { p_client: client, p_enabled: body.enabled },
        'MeReturnRemindersUpdate', mapReturnRemindersAccount);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

// ---------------------------------------------------------------- links /rr/<token>

/**
 * The /rr/<token> page (site and app): read-only. `rebook` is the «Записаться снова» rule (docs/REBOOK.md) over
 * the public catalog: the same master and services when they can still be booked, else the master step, else the
 * salon page; null when the salon takes no online bookings. A failed catalog read falls back to the salon page.
 */
export async function readReturnReminderView(
    token: string,
    deps: { db?: ReturnReminderDb; anon?: DbClient } = {},
): Promise<ReturnReminderResult<ReturnReminderView>> {
    if (!isReturnReminderToken(token)) return { ok: true, data: { state: 'invalid' } };
    const page = await callReturnReminder(deps.db ?? db(), 'return_reminder_by_token', { p_token_hash: hashReturnReminderToken(token) },
        'ReturnReminderView', mapReturnReminderPage);
    if (!page.ok) return page;
    if (!page.data) return { ok: true, data: { state: 'invalid' } };
    const { visit } = page.data;
    let rebook: ReturnReminderRebook | null;
    const catalog = await readRebookCatalog(deps.anon ?? createSupabaseAnonClient(), [visit]);
    if (catalog.ok) {
        const preset = resolveRebookPreset(visit, catalog.catalog);
        rebook = preset
            ? { action: preset.action, preset: { branchId: preset.branchId, staffId: preset.staffId, serviceIds: preset.serviceIds }, webPath: preset.webPath }
            : null;
    } else {
        logError('ReturnReminderView', 'Booking catalog could not be read', { error: catalog.error instanceof Error ? catalog.error.name : 'unknown' });
        rebook = { action: 'business_page', preset: { branchId: null, staffId: null, serviceIds: [] }, webPath: businessPagePath(visit.business.slug) };
    }
    return {
        ok: true,
        data: {
            state: 'open',
            businessName: visit.business.name,
            businessSlug: visit.business.slug,
            branchName: page.data.branchName,
            staffName: page.data.staffName,
            service: page.data.service,
            lastVisitAt: page.data.lastVisitAt,
            timeZone: page.data.timeZone,
            elapsedDays: page.data.elapsedDays,
            optedOut: page.data.optedOut,
            rebook,
        },
    };
}

/** POST /api/return-reminders/view { token } → ReturnReminderView */
export async function runReturnReminderViewHttp(req: Request): Promise<NextResponse> {
    if (!returnRemindersEnabled()) return unavailable();
    const body = await readJson(req);
    if (!body || !isReturnReminderToken(body.token)) return invalid();
    const result = await readReturnReminderView(body.token);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}

/** POST /api/return-reminders/opt-out { token, scope } → { state: 'opted_out' | 'invalid' } */
export async function runReturnReminderOptOutHttp(req: Request): Promise<NextResponse> {
    if (!returnRemindersEnabled()) return unavailable();
    const body = await readJson(req);
    if (!body || !isReturnReminderToken(body.token)
        || typeof body.scope !== 'string' || !(RETURN_REMINDER_OPT_OUT_SCOPES as readonly string[]).includes(body.scope)) {
        return invalid();
    }
    const result = await callReturnReminder(db(), 'opt_out_return_reminders_by_token', {
        p_token_hash: hashReturnReminderToken(body.token), p_scope: body.scope as ReturnReminderOptOutScope,
    }, 'ReturnReminderOptOut', mapReturnReminderOptOut);
    if (!result.ok) return result.response;
    return createSuccessResponse(result.data);
}
