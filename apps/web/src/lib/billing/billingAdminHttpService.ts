import { NextResponse } from 'next/server';
import type { z } from 'zod';

import { serverBillingRu } from '@/app/_components/i18n/dictionaries/serverBilling.ru';
import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import {
    adminInvoiceSchema,
    adminIssueBillingInvoice,
    BILLING_CSV_CONTENT_TYPE,
    confirmBillingPayment,
    confirmSchema,
    createBillingPromoCode,
    esfSchema,
    exportBilling,
    exportQuerySchema,
    launchBilling,
    launchSchema,
    listBillingPlans,
    listBillingPromoCodes,
    listBillingSubscriptions,
    loadBillingSettings,
    loadBusinessBilling,
    planPatchSchema,
    promoAttachSchema,
    promoCreateSchema,
    recordBillingRefund,
    refundSchema,
    rejectBillingPayment,
    rejectSchema,
    setBillingInvoiceEsf,
    setBillingPromo,
    setBillingSubscription,
    setSubscriptionSchema,
    settingsPatchSchema,
    subscriptionsQuerySchema,
    updateBillingPlan,
    updateBillingSettings,
    voidBillingInvoice,
    voidSchema,
} from '@/lib/billing/billingAdminService';
import type { BillingFailure } from '@/lib/billing/billingErrors';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';

/**
 * HTTP layer of /admin/api/billing/* — super admin only (requireCurrentSuperAdmin: cookie session,
 * global super admin), every write recorded with the admin as actor in billing_events.
 */

const M = serverBillingRu;

type Admin = ReturnType<typeof getServiceClient>;
type Handler = (ctx: { admin: Admin; actor: string }) => Promise<NextResponse>;

async function asSuperAdmin(handler: Handler): Promise<NextResponse> {
    const access = await requireCurrentSuperAdmin();
    if (!access.ok) return access.response;
    return handler({ admin: getServiceClient(), actor: access.user.id });
}

function respond<T>(result: { ok: true; data: T } | BillingFailure): NextResponse {
    return result.ok
        ? createSuccessResponse(result.data)
        : createErrorResponse(result.error, result.message, result.details, result.status);
}

function invalid(error: z.ZodError, message?: string): NextResponse {
    const field = error.issues[0]?.path.join('.') || 'body';
    return createErrorResponse('validation', message ?? M['server.billing.invalidField'].replace('{field}', field), { field }, 400);
}

async function body(req: Request): Promise<unknown> {
    try {
        return await req.json();
    } catch {
        return undefined;
    }
}

const query = (req: Request) => Object.fromEntries(new URL(req.url).searchParams.entries());

/** GET /admin/api/billing/subscriptions?status=&pending=1&q=&limit=&offset= */
export async function runAdminBillingSubscriptionsHttp(req: Request) {
    return asSuperAdmin(async ({ admin }) => {
        const parsed = subscriptionsQuerySchema.safeParse(query(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await listBillingSubscriptions(admin, parsed.data));
    });
}

/** GET /admin/api/billing/businesses/[bizId] */
export async function runAdminBillingBusinessHttp(context: unknown) {
    const bizId = await getRouteParamUuid(context, 'bizId');
    return asSuperAdmin(async ({ admin }) => respond(await loadBusinessBilling(admin, bizId)));
}

/** POST /admin/api/billing/payments/[id]/confirm { kkm_receipt_no? } */
export async function runAdminBillingConfirmHttp(req: Request, context: unknown) {
    const paymentId = await getRouteParamUuid(context, 'id');
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = confirmSchema.safeParse((await body(req)) ?? {});
        if (!parsed.success) return invalid(parsed.error);
        return respond(await confirmBillingPayment(admin, paymentId, actor, parsed.data.kkm_receipt_no || null));
    });
}

/** POST /admin/api/billing/payments/[id]/reject { reason } */
export async function runAdminBillingRejectHttp(req: Request, context: unknown) {
    const paymentId = await getRouteParamUuid(context, 'id');
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = rejectSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error, M['server.billing.reasonRequired']);
        return respond(await rejectBillingPayment(admin, paymentId, actor, parsed.data.reason));
    });
}

/** POST /admin/api/billing/refunds { payment_id, amount_tyiyn, reason, reference? } */
export async function runAdminBillingRefundHttp(req: Request) {
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = refundSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await recordBillingRefund(admin, parsed.data, actor));
    });
}

/** POST /admin/api/billing/subscriptions/[bizId]/set { status, plan_code?, billing_cycle?, period_end?, reason } */
export async function runAdminBillingSetSubscriptionHttp(req: Request, context: unknown) {
    const bizId = await getRouteParamUuid(context, 'bizId');
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = setSubscriptionSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await setBillingSubscription(admin, bizId, parsed.data, actor));
    });
}

/** POST /admin/api/billing/subscriptions/[bizId]/promo { code | null } */
export async function runAdminBillingPromoHttp(req: Request, context: unknown) {
    const bizId = await getRouteParamUuid(context, 'bizId');
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = promoAttachSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await setBillingPromo(admin, bizId, parsed.data.code, actor));
    });
}

/** POST /admin/api/billing/invoices { biz_id, plan_code, billing_cycle, promo_code? } */
export async function runAdminBillingInvoiceHttp(req: Request) {
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = adminInvoiceSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await adminIssueBillingInvoice(admin, parsed.data, actor));
    });
}

/** POST /admin/api/billing/invoices/[id]/void { reason } */
export async function runAdminBillingVoidHttp(req: Request, context: unknown) {
    const invoiceId = await getRouteParamUuid(context, 'id');
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = voidSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error, M['server.billing.reasonRequired']);
        return respond(await voidBillingInvoice(admin, invoiceId, parsed.data.reason, actor));
    });
}

/** POST /admin/api/billing/invoices/[id]/esf { esf_number } */
export async function runAdminBillingEsfHttp(req: Request, context: unknown) {
    const invoiceId = await getRouteParamUuid(context, 'id');
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = esfSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await setBillingInvoiceEsf(admin, invoiceId, parsed.data.esf_number, actor));
    });
}

/** GET /admin/api/billing/settings */
export async function runAdminBillingSettingsGetHttp() {
    return asSuperAdmin(async ({ admin }) => respond(await loadBillingSettings(admin)));
}

/** PUT /admin/api/billing/settings (partial) */
export async function runAdminBillingSettingsPutHttp(req: Request) {
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = settingsPatchSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await updateBillingSettings(admin, parsed.data, actor));
    });
}

/** GET /admin/api/billing/plans */
export async function runAdminBillingPlansGetHttp() {
    return asSuperAdmin(async ({ admin }) => respond(await listBillingPlans(admin)));
}

/** PUT /admin/api/billing/plans { code, patch } */
export async function runAdminBillingPlansPutHttp(req: Request) {
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = planPatchSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await updateBillingPlan(admin, parsed.data, actor));
    });
}

/** GET /admin/api/billing/promo-codes */
export async function runAdminBillingPromoCodesGetHttp() {
    return asSuperAdmin(async ({ admin }) => respond(await listBillingPromoCodes(admin)));
}

/** POST /admin/api/billing/promo-codes */
export async function runAdminBillingPromoCodesPostHttp(req: Request) {
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = promoCreateSchema.safeParse(await body(req));
        if (!parsed.success) return invalid(parsed.error);
        return respond(await createBillingPromoCode(admin, parsed.data, actor));
    });
}

/** POST /admin/api/billing/launch { confirm: "LAUNCH" } */
export async function runAdminBillingLaunchHttp(req: Request) {
    return asSuperAdmin(async ({ admin, actor }) => {
        const parsed = launchSchema.safeParse(await body(req));
        if (!parsed.success) return createErrorResponse('validation', M['server.billing.launchConfirmRequired'], undefined, 400);
        return respond(await launchBilling(admin, actor));
    });
}

/** GET /admin/api/billing/export?kind=invoices|payments&from=YYYY-MM-DD&to=YYYY-MM-DD */
export async function runAdminBillingExportHttp(req: Request) {
    return asSuperAdmin(async ({ admin }) => {
        const parsed = exportQuerySchema.safeParse(query(req));
        if (!parsed.success) return createErrorResponse('validation', M['server.billing.exportRangeInvalid'], undefined, 400);
        const result = await exportBilling(admin, parsed.data);
        if (!result.ok) return respond(result);
        return new NextResponse(result.data.body, {
            status: 200,
            headers: {
                'Content-Type': BILLING_CSV_CONTENT_TYPE,
                'Content-Disposition': `attachment; filename="${result.data.filename}"`,
                'Cache-Control': 'no-store',
            },
        });
    });
}
