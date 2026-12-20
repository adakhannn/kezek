import type { NextResponse } from 'next/server';
import type { z } from 'zod';

import { serverBillingRu } from '@/app/_components/i18n/dictionaries/serverBilling.ru';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { BizAccessError } from '@/lib/authDiagnostics';
import {
    acceptBillingOffer,
    acceptOfferSchema,
    buyerSchema,
    downgradeSchema,
    onlineStaffSchema,
    setOnlineStaff,
    issueBillingInvoice,
    issueInvoiceSchema,
    loadBillingInvoice,
    loadBillingOverview,
    RECEIPT_MAX_BYTES,
    reportBillingPayment,
    reportPaymentSchema,
    setBillingBuyer,
    setBillingDowngrade,
    setBillingRenewal,
    type BillingRole,
} from '@/lib/billing/billingDashboardService';
import type { BillingFailure } from '@/lib/billing/billingErrors';
import { checkVerifiedPrincipalRateLimit, getRateLimitIdentifier, getTrustedRateLimitIdentifier, rateLimitDeniedResponse } from '@/lib/rateLimit';
import { getRouteParamUuid } from '@/lib/routeParams';
import { isBusinessOwner } from '@/lib/staffApplicationApprovalService';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP layer of /api/dashboard/billing/* (cookie session or Bearer token, the current business of the
 * caller). Rights (TARIFFS §7): owner, admin and manager of the business (and a super admin who opened
 * it) see the plan and report payments; only the owner chooses a plan, accepts the offer, enters buyer
 * details, gets invoices and downgrades; the owner or a super admin cancels or resumes the renewal.
 */

const M = serverBillingRu;

/** Per user and business: 20 billing commands in 10 minutes (the ingress budget applies first). */
export const BILLING_PRINCIPAL_LIMIT = { maxRequests: 20, windowMs: 10 * 60 * 1000 };

type Context = { admin: ReturnType<typeof getServiceClient>; bizId: string; userId: string; role: BillingRole };

async function resolveContext(): Promise<Context | NextResponse> {
    let ctx: Awaited<ReturnType<typeof getBizContextForManagers>>;
    try {
        ctx = await getBizContextForManagers();
    } catch (error) {
        if (error instanceof BizAccessError) {
            return error.code === 'NOT_AUTHENTICATED'
                ? createErrorResponse('auth', serverCommonRu['server.common.authRequired'], undefined, 401)
                : createErrorResponse('forbidden', M['server.billing.noAccess'], undefined, 403);
        }
        throw error;
    }
    const admin = getServiceClient();
    const role = await resolveBillingRole({ supabase: ctx.supabase, admin, userId: ctx.userId, bizId: ctx.bizId });
    return { admin, bizId: ctx.bizId, userId: ctx.userId, role };
}

/**
 * The billing role of a manager context: owner (owner_id or owner role), else a super admin who
 * opened the business, else manager. The dashboard page resolves it the same way as the API.
 */
export async function resolveBillingRole(params: {
    supabase: Pick<Awaited<ReturnType<typeof getBizContextForManagers>>['supabase'], 'rpc'>;
    admin: ReturnType<typeof getServiceClient>;
    userId: string;
    bizId: string;
}): Promise<BillingRole> {
    const [{ data: isSuper }, owner] = await Promise.all([
        params.supabase.rpc('is_super_admin'),
        isBusinessOwner({ admin: params.admin, userId: params.userId, bizId: params.bizId }),
    ]);
    return owner ? 'owner' : isSuper ? 'super_admin' : 'manager';
}

const isResponse = (value: unknown): value is NextResponse => value instanceof Response;

function fail(failure: BillingFailure): NextResponse {
    return createErrorResponse(failure.error, failure.message, failure.details, failure.status);
}

function respond<T>(result: { ok: true; data: T } | BillingFailure): NextResponse {
    return result.ok ? createSuccessResponse(result.data) : fail(result);
}

function invalid(error: z.ZodError): NextResponse {
    const field = error.issues[0]?.path.join('.') || 'body';
    return createErrorResponse('validation', M['server.billing.invalidField'].replace('{field}', field), { field }, 400);
}

async function readJson(req: Request): Promise<unknown> {
    try {
        return await req.json();
    } catch {
        return undefined;
    }
}

/**
 * Runs a command for the allowed roles under the per-principal limit. `allowed` lists the roles; the
 * owner-only message is used when a manager asks for an owner command.
 */
async function command(req: Request, routeId: `/${string}`, allowed: BillingRole[], action: (ctx: Context) => Promise<NextResponse>) {
    const ctx = await resolveContext();
    if (isResponse(ctx)) return ctx;
    // The page may show another business than the current one (another tab switched it): nothing is written then.
    const mismatch = businessMismatchResponse(req, ctx.bizId);
    if (mismatch) return mismatch;
    if (!allowed.includes(ctx.role)) {
        return createErrorResponse('forbidden', M['server.billing.onlyOwner'], { role: ctx.role }, 403);
    }
    const limit = await checkVerifiedPrincipalRateLimit(req, routeId, { userId: ctx.userId, bizId: ctx.bizId }, BILLING_PRINCIPAL_LIMIT);
    if (!limit.success) return rateLimitDeniedResponse(limit);
    return action(ctx);
}

/** GET /api/dashboard/billing */
export async function runBillingOverviewHttp(req?: Request): Promise<NextResponse> {
    const ctx = await resolveContext();
    if (isResponse(ctx)) return ctx;
    const mismatch = businessMismatchResponse(req, ctx.bizId);
    if (mismatch) return mismatch;
    return respond(await loadBillingOverview(ctx.admin, ctx.bizId, ctx.userId, ctx.role));
}

/** POST /api/dashboard/billing/buyer */
export async function runBillingBuyerHttp(req: Request): Promise<NextResponse> {
    return command(req, '/api/dashboard/billing/buyer', ['owner'], async ({ admin, bizId, userId }) => {
        const parsed = buyerSchema.safeParse(await readJson(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await setBillingBuyer(admin, bizId, userId, parsed.data));
    });
}

/** The client address for the acceptance log: the trusted ingress header, else the first forwarded one. */
function clientAddress(req: Request): string | null {
    const value = getTrustedRateLimitIdentifier(req) ?? getRateLimitIdentifier(req);
    return value && value !== 'unknown' && value !== 'development-local' ? value.slice(0, 64) : null;
}

/** POST /api/dashboard/billing/accept-offer */
export async function runBillingAcceptOfferHttp(req: Request): Promise<NextResponse> {
    return command(req, '/api/dashboard/billing/accept-offer', ['owner'], async ({ admin, bizId, userId }) => {
        const parsed = acceptOfferSchema.safeParse(await readJson(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await acceptBillingOffer(admin, {
            bizId, userId, offerVersion: parsed.data.offer_version,
            ip: clientAddress(req), userAgent: req.headers.get('user-agent')?.slice(0, 500) ?? null,
        }));
    });
}

/** POST /api/dashboard/billing/invoices */
export async function runBillingIssueInvoiceHttp(req: Request): Promise<NextResponse> {
    return command(req, '/api/dashboard/billing/invoices', ['owner'], async ({ admin, bizId, userId }) => {
        const parsed = issueInvoiceSchema.safeParse(await readJson(req));
        if (!parsed.success) return invalid(parsed.error);
        const result = await issueBillingInvoice(admin, bizId, userId, parsed.data);
        if (!result.ok) return fail(result);
        return createSuccessResponse(result.data, undefined);
    });
}

const formText = (form: FormData, key: string) => {
    const value = form.get(key);
    return typeof value === 'string' ? value : undefined;
};

/** POST /api/dashboard/billing/invoices/[id]/report-payment (JSON, or multipart with a `receipt` file) */
export async function runBillingReportPaymentHttp(req: Request, context: unknown): Promise<NextResponse> {
    const invoiceId = await getRouteParamUuid(context, 'id');
    return command(req, '/api/dashboard/billing/invoices/[id]/report-payment', ['owner', 'manager', 'super_admin'], async ({ admin, bizId, userId }) => {
        let body: unknown;
        let receipt: File | null = null;
        if ((req.headers.get('content-type') ?? '').includes('multipart/form-data')) {
            const form = await req.formData().catch(() => null);
            if (!form) return createErrorResponse('validation', M['server.billing.invalidField'].replace('{field}', 'body'), { field: 'body' }, 400);
            body = Object.fromEntries(['method', 'paid_on', 'bank_reference', 'payer_name', 'payer_inn']
                .map(key => [key, formText(form, key)]).filter(([, value]) => value !== undefined));
            const file = form.get('receipt');
            if (file instanceof File && file.size > 0) {
                if (file.size > RECEIPT_MAX_BYTES) return createErrorResponse('validation', M['server.billing.receiptInvalid'], undefined, 400);
                receipt = file;
            }
        } else {
            body = await readJson(req);
        }
        const parsed = reportPaymentSchema.safeParse(body);
        if (!parsed.success) return invalid(parsed.error);
        return respond(await reportBillingPayment(admin, { bizId, userId, invoiceId, input: parsed.data, receipt }));
    });
}

/** POST /api/dashboard/billing/cancel-renewal and /resume-renewal */
export async function runBillingRenewalHttp(req: Request, cancel: boolean): Promise<NextResponse> {
    const routeId = cancel ? '/api/dashboard/billing/cancel-renewal' : '/api/dashboard/billing/resume-renewal';
    return command(req, routeId, ['owner', 'super_admin'], async ({ admin, bizId, userId }) =>
        respond(await setBillingRenewal(admin, bizId, userId, cancel)));
}

/** POST /api/dashboard/billing/downgrade ({ plan_code: null } clears it) */
export async function runBillingDowngradeHttp(req: Request): Promise<NextResponse> {
    return command(req, '/api/dashboard/billing/downgrade', ['owner'], async ({ admin, bizId, userId }) => {
        const parsed = downgradeSchema.safeParse(await readJson(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await setBillingDowngrade(admin, bizId, userId, parsed.data.plan_code));
    });
}

/** POST /api/dashboard/billing/online-staff: the owner picks who keeps online booking ({ staff_ids }). */
export async function runBillingOnlineStaffHttp(req: Request): Promise<NextResponse> {
    return command(req, '/api/dashboard/billing/online-staff', ['owner'], async ({ admin, bizId, userId }) => {
        const parsed = onlineStaffSchema.safeParse(await readJson(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await setOnlineStaff(admin, bizId, userId, parsed.data.staff_ids));
    });
}

/** GET /api/dashboard/billing/invoices/[id] */
export async function runBillingInvoiceHttp(context: unknown): Promise<NextResponse> {
    const invoiceId = await getRouteParamUuid(context, 'id');
    const ctx = await resolveContext();
    if (isResponse(ctx)) return ctx;
    return respond(await loadBillingInvoice(ctx.admin, ctx.bizId, invoiceId));
}
