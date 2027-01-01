/**
 * The HTTP side of the gift certificates (docs/GIFT_CERTIFICATES.md, docs/api/BUSINESS_WORKFLOWS.md). The owner's routes take the business
 * of the cabinet; the route of a shift takes the master's own card, or `staffId` from the owner.
 */
import { CERTIFICATE_PAYMENTS, MAX_CERTIFICATE_NAME, MAX_CERTIFICATE_SUM } from '@shared-client/giftCertificates';
import { isUuid } from '@shared-client/validation';
import type { NextResponse } from 'next/server';
import { z } from 'zod';

import { serverCertificatesRu as M } from '@/app/_components/i18n/dictionaries/serverCertificates.ru';
import { createErrorResponse, createSuccessResponse, staffAccessErrorResponse } from '@/lib/apiErrorHandler';
import { getStaffContextForRequest } from '@/lib/authBiz';
import { planFeatureDenial } from '@/lib/billing/planAccess';
import {
    cancelCertificate, extendCertificate, listCertificates, readCertificate, readCertificateFinance, reissueCertificate, sellCertificate, setLineCertificate,
    type CertificateResult,
} from '@/lib/giftCertificates';
import { getRouteParamUuid } from '@/lib/routeParams';
import { getServiceClient } from '@/lib/supabaseService';
import { validateQuery, validateRequest } from '@/lib/validation/apiValidation';
import { visitPackageFinanceQuerySchema } from '@/lib/validation/schemas';
import { withManagerContext, type ManagerContext } from '@/lib/withManagerContext';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const version = z.number().int().positive();
const name = z.string().trim().max(MAX_CERTIFICATE_NAME).nullish();

export const sellCertificateSchema = z.object({
    amount: z.number().int().min(1).max(MAX_CERTIFICATE_SUM),
    paymentMethod: z.enum(CERTIFICATE_PAYMENTS),
    branchId: z.string().uuid().nullish(),
    recipientName: name,
    giverName: name,
}).strict();
export const extendCertificateSchema = z.object({ version, validUntil: day }).strict();
export const reissueCertificateSchema = z.object({ version }).strict();
export const cancelCertificateSchema = z.object({ version, reason: z.string().trim().min(3).max(500), expectedRefund: z.number().finite().nonnegative().max(MAX_CERTIFICATE_SUM) }).strict();
export const listCertificatesQuerySchema = z.object({
    finished: z.enum(['0', '1']).optional(),
    search: z.string().trim().max(100).optional(),
    before: z.string().datetime({ offset: true }).optional(),
    beforeId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
}).strict();
export const lineCertificateSchema = z.object({
    itemId: z.string().uuid(),
    /** Null takes the certificate off. */
    code: z.string().trim().min(1).max(200).nullable(),
    expectedRevision: z.number().int().nonnegative(),
    /** Only the owner: whose shift it is. */
    staffId: z.string().uuid().optional(),
}).strict();

function respond<T>(result: CertificateResult<T>): NextResponse {
    return result.ok ? createSuccessResponse(result.data) : createErrorResponse(result.error, result.message, result.details, result.status);
}
const scope = ({ bizId, userId }: ManagerContext) => ({ bizId, actorId: userId });

/** GET /api/dashboard/gift-certificates?finished&search&before&beforeId&limit */
export async function runListCertificatesHttp(req: Request): Promise<NextResponse> {
    const query = validateQuery(new URL(req.url), listCertificatesQuerySchema);
    if (!query.success) return query.response;
    const { finished, ...rest } = query.data;
    return withManagerContext(req, 'GiftCertificates', async (ctx) => respond(await listCertificates(ctx.admin, scope(ctx), { ...rest, finished: finished === '1' })));
}

/** POST /api/dashboard/gift-certificates: one `Idempotency-Key` per sale, so a lost answer or a double press never sells twice. */
export async function runSellCertificateHttp(req: Request): Promise<NextResponse> {
    const requestId = req.headers.get('idempotency-key')?.trim() ?? '';
    if (!isUuid(requestId)) return createErrorResponse('validation', M['server.certificates.keyRequired'], undefined, 400);
    const body = await validateRequest(req, sellCertificateSchema);
    if (!body.success) return body.response;
    return withManagerContext(req, 'SellGiftCertificate', async (ctx) => {
        // Selling is a feature of the tariff; what is sold already is honoured on any. Whether the section is on, the sale itself checks.
        const denied = await planFeatureDenial(ctx.admin, ctx.bizId, 'gift_certificates');
        return denied ?? respond(await sellCertificate(ctx.admin, scope(ctx), { ...body.data, requestId }));
    });
}

/** GET /api/dashboard/gift-certificates/[id] */
export async function runReadCertificateHttp(req: Request, context: unknown): Promise<NextResponse> {
    const id = await getRouteParamUuid(context, 'id');
    return withManagerContext(req, 'GiftCertificate', async (ctx) => respond(await readCertificate(ctx.admin, scope(ctx), id)));
}

/** POST /api/dashboard/gift-certificates/[id]/extend */
export async function runExtendCertificateHttp(req: Request, context: unknown): Promise<NextResponse> {
    const id = await getRouteParamUuid(context, 'id');
    const body = await validateRequest(req, extendCertificateSchema);
    if (!body.success) return body.response;
    return withManagerContext(req, 'ExtendGiftCertificate', async (ctx) => respond(await extendCertificate(ctx.admin, scope(ctx), id, body.data)));
}

/** POST /api/dashboard/gift-certificates/[id]/reissue */
export async function runReissueCertificateHttp(req: Request, context: unknown): Promise<NextResponse> {
    const id = await getRouteParamUuid(context, 'id');
    const body = await validateRequest(req, reissueCertificateSchema);
    if (!body.success) return body.response;
    return withManagerContext(req, 'ReissueGiftCertificate', async (ctx) => respond(await reissueCertificate(ctx.admin, scope(ctx), id, body.data)));
}

/** POST /api/dashboard/gift-certificates/[id]/cancel: the remainder goes back to the guest; no tariff is asked, it is their money. */
export async function runCancelCertificateHttp(req: Request, context: unknown): Promise<NextResponse> {
    const id = await getRouteParamUuid(context, 'id');
    const body = await validateRequest(req, cancelCertificateSchema);
    if (!body.success) return body.response;
    return withManagerContext(req, 'CancelGiftCertificate', async (ctx) => respond(await cancelCertificate(ctx.admin, scope(ctx), id, body.data)));
}

/** GET /api/dashboard/finance/certificates?dateFrom&dateTo&branchId */
export async function runCertificateFinanceHttp(req: Request): Promise<NextResponse> {
    const query = validateQuery(new URL(req.url), visitPackageFinanceQuerySchema);
    if (!query.success) return query.response;
    return withManagerContext(req, 'GiftCertificateFinance', async (ctx) => respond(await readCertificateFinance(ctx.admin, scope(ctx), query.data)));
}

/** POST /api/staff/shift/certificate: the master on their own shift, the owner on the shift of `staffId`. */
export async function runLineCertificateHttp(req: Request): Promise<NextResponse> {
    const body = await validateRequest(req, lineCertificateSchema);
    if (!body.success) return body.response;
    const { staffId, ...line } = body.data;
    try {
        if (staffId) {
            return await withManagerContext(req, 'ShiftCertificate', async (ctx) => respond(await setLineCertificate(ctx.admin, { ...scope(ctx), staffId }, line)));
        }
        const own = await getStaffContextForRequest(req, 'ShiftCertificate');
        return respond(await setLineCertificate(getServiceClient(), { bizId: own.bizId, staffId: own.staffId, actorId: own.userId ?? '' }, line));
    } catch (error) {
        // Refusals of the chosen staff card (ARCH-02) are ordinary answers.
        const access = staffAccessErrorResponse(error);
        if (access) return access;
        throw error;
    }
}
