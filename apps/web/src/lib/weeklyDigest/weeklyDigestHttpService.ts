import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { serverReportsRu as M } from '@/app/_components/i18n/dictionaries/serverReports.ru';
import { accessCheckUnavailableResponse } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { logError } from '@/lib/log';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';
import { runWeeklyDigest, toWeeklyDigest, UNSUBSCRIBE_TOKEN, unsubscribeTokenHash } from '@/lib/weeklyDigest/weeklyDigestService';
import type { WeeklyDigestState } from '@/lib/weeklyDigest/weeklyDigestTypes';

/**
 * HTTP layer of the weekly digest «Итоги недели» (docs/digest/WEEKLY_DIGEST.md, docs/api/BUSINESS_WORKFLOWS.md):
 *   GET  /api/cron/weekly-digest                        hourly worker (cron secret);
 *   GET  /api/dashboard/weekly-digest                   the latest digest and both settings (owner, admin, manager);
 *   PUT  /api/dashboard/weekly-digest {email_enabled?, push_enabled?}  «Итоги недели на почту» / «в приложении»
 *                                                       (owner or platform admin);
 *   POST /api/weekly-digest/unsubscribe/[token]         the letter's link (page button and RFC 8058 one-click).
 */

const isResponse = (value: unknown): value is NextResponse => value instanceof Response;
const unavailable = () => createErrorResponse('service_unavailable', M['server.reports.weeklyDigest.unavailable'], undefined, 503);
const forbidden = () => createErrorResponse('forbidden', M['server.reports.weeklyDigest.forbidden'], undefined, 403);

// ------------------------------------------------------------------------------------------------ cron

export async function runWeeklyDigestCronHttp(req: Request): Promise<NextResponse> {
    if (!isAuthorizedCronRequest(req, process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET)) {
        return createErrorResponse('auth', serverCommonRu['server.common.notAuthorized'], undefined, 401);
    }
    return trackCronExecution('weekly-digest', async () => {
        const result = await runWeeklyDigest(getServiceClient());
        if (result.unavailable) return createSuccessResponse({ ...result, enabled: false });
        if (result.errors > 0) return createErrorResponse('internal', serverCommonRu['server.common.internalError'], result, 500);
        return createSuccessResponse(result);
    });
}

// ------------------------------------------------------------------------------------------------ dashboard

type Scope = { bizId: string; userId: string; canEdit: boolean; admin: ReturnType<typeof getServiceClient> };

async function resolveScope(req: Request): Promise<Scope | NextResponse> {
    let manager: Awaited<ReturnType<typeof getBizContextForManagers>>;
    try {
        manager = await getBizContextForManagers();
    } catch (error) {
        if (error instanceof BizAccessError) {
            if (error.code === 'NOT_AUTHENTICATED') return createErrorResponse('auth', serverCommonRu['server.common.notAuthorized'], undefined, 401);
            if (error.code === 'SERVICE_UNAVAILABLE') return accessCheckUnavailableResponse();
            return forbidden();
        }
        throw error;
    }
    const mismatch = businessMismatchResponse(req, manager.bizId);
    if (mismatch) return mismatch;
    const admin = getServiceClient();
    let canEdit: boolean;
    try {
        const [{ data: isSuper }, owner] = await Promise.all([
            manager.supabase.rpc('is_super_admin'),
            isBusinessOwner({ admin, userId: manager.userId, bizId: manager.bizId }),
        ]);
        canEdit = isSuper === true || owner;
    } catch {
        return accessCheckUnavailableResponse();
    }
    return { bizId: manager.bizId, userId: manager.userId, canEdit, admin };
}

async function readState(scope: Scope): Promise<WeeklyDigestState | NextResponse> {
    const { data, error } = await scope.admin.rpc('weekly_digest_latest', { p_biz: scope.bizId, p_actor: scope.userId });
    if (error) {
        if (String(error.message ?? '').includes('WEEKLY_DIGEST_FORBIDDEN')) return forbidden();
        logError('WeeklyDigest', 'weekly_digest_latest failed', { code: error.code });
        return unavailable();
    }
    const value = (data ?? {}) as { email_enabled?: unknown; push_enabled?: unknown; digest?: { id: string; week_start: string; created_at: string; data: unknown; advice: string | null } | null };
    const digest = value.digest
        ? toWeeklyDigest({ id: value.digest.id, week_start: value.digest.week_start, created_at: value.digest.created_at,
            data: value.digest.data as never, advice: value.digest.advice })
        : null;
    return { email_enabled: value.email_enabled !== false, push_enabled: value.push_enabled !== false, can_edit: scope.canEdit, digest };
}

/** GET /api/dashboard/weekly-digest → {email_enabled, push_enabled, can_edit, digest} */
export async function runWeeklyDigestReadHttp(req: Request): Promise<NextResponse> {
    const scope = await resolveScope(req);
    if (isResponse(scope)) return scope;
    const state = await readState(scope);
    return isResponse(state) ? state : createSuccessResponse(undefined, state);
}

const settingSchema = z.object({ email_enabled: z.boolean().optional(), push_enabled: z.boolean().optional() }).strict()
    .refine((value) => value.email_enabled !== undefined || value.push_enabled !== undefined);

/** PUT /api/dashboard/weekly-digest {email_enabled?, push_enabled?} (at least one) → the same body as GET. */
export async function runWeeklyDigestWriteHttp(req: Request): Promise<NextResponse> {
    const scope = await resolveScope(req);
    if (isResponse(scope)) return scope;
    if (!scope.canEdit) return createErrorResponse('forbidden', M['server.reports.weeklyDigest.ownerOnly'], undefined, 403);
    const parsed = settingSchema.safeParse(await req.json().catch(() => undefined));
    if (!parsed.success) return createErrorResponse('validation', M['server.reports.weeklyDigest.invalid'], undefined, 400);
    const { error } = await scope.admin.rpc('weekly_digest_set_channels', {
        p_biz: scope.bizId, p_actor: scope.userId, p_email: parsed.data.email_enabled, p_push: parsed.data.push_enabled,
    });
    if (error) {
        if (String(error.message ?? '').includes('WEEKLY_DIGEST_FORBIDDEN')) return createErrorResponse('forbidden', M['server.reports.weeklyDigest.ownerOnly'], undefined, 403);
        logError('WeeklyDigest', 'weekly_digest_set_channels failed', { code: error.code });
        return unavailable();
    }
    const state = await readState(scope);
    return isResponse(state) ? state : createSuccessResponse(undefined, state);
}

// ------------------------------------------------------------------------------------------------ unsubscribe

export type UnsubscribeView = { found: false } | { found: true; business_name: string; email_enabled: boolean };

/** The unsubscribe page's read (no change) or the change itself. Never throws; an unknown token reads found:false. */
export async function weeklyDigestUnsubscribe(token: string, apply: boolean): Promise<UnsubscribeView | null> {
    if (!UNSUBSCRIBE_TOKEN.test(token)) return { found: false };
    try {
        const { data, error } = await getServiceClient().rpc('weekly_digest_unsubscribe', { p_token_hash: unsubscribeTokenHash(token), p_apply: apply });
        if (error) {
            logError('WeeklyDigest', 'weekly_digest_unsubscribe failed', { code: error.code });
            return null;
        }
        const value = (data ?? {}) as { found?: unknown; business_name?: unknown; email_enabled?: unknown };
        if (value.found !== true) return { found: false };
        return { found: true, business_name: typeof value.business_name === 'string' ? value.business_name : '', email_enabled: value.email_enabled !== false };
    } catch (error) {
        logError('WeeklyDigest', 'weekly_digest_unsubscribe threw', error);
        return null;
    }
}

/** POST /api/weekly-digest/unsubscribe/[token] → {email_enabled:false, business_name}; 404 for an unknown or old link. */
export async function runWeeklyDigestUnsubscribeHttp(token: string): Promise<NextResponse> {
    const result = await weeklyDigestUnsubscribe(token, true);
    if (!result) return unavailable();
    if (!result.found) return createErrorResponse('not_found', M['server.reports.weeklyDigest.linkInvalid'], undefined, 404);
    return createSuccessResponse(undefined, { email_enabled: result.email_enabled, business_name: result.business_name });
}
