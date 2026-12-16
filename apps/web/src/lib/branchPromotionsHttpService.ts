import { NextResponse } from 'next/server';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { planFeatureDenial } from '@/lib/billing/planAccess';
import { createBranchPromotion, listBranchPromotions } from '@/lib/branchPromotionsService';
import { getRouteParamUuid } from '@/lib/routeParams';
import { sectionDenial } from '@/lib/sections/businessSections';
import { withManagerContext } from '@/lib/withManagerContext';

/** The JSON body, read after the caller is authorized; malformed JSON is a localized 400, not a 500. */
export async function readPromotionBody(req: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
    try {
        return { ok: true, body: await req.json() };
    } catch {
        return {
            ok: false,
            response: createErrorResponse('validation', serverBookingRu['server.booking.promotionBodyInvalid'],
                { field: 'body', code: 'invalid' }, 400),
        };
    }
}

export async function runListBranchPromotionsHttp(
    req: Request,
    context: unknown,
): Promise<NextResponse> {
    const branchId = await getRouteParamUuid(context, 'branchId');

    return withManagerContext(req, 'BranchPromotions', async ({ admin, bizId }) => {
        const result = await listBranchPromotions({
            admin,
            branchId,
            bizId,
        });

        if (!result.ok) {
            return createErrorResponse(result.error, result.message, result.details, result.status);
        }

        return createSuccessResponse(result.payload);
    });
}

export async function runCreateBranchPromotionHttp(
    req: Request,
    context: unknown,
): Promise<NextResponse> {
    const branchId = await getRouteParamUuid(context, 'branchId');

    return withManagerContext(req, 'BranchPromotions', async ({ admin, bizId }) => {
        const parsed = await readPromotionBody(req);
        if (!parsed.ok) return parsed.response;
        // New promotions are a paid feature after tariffs launch; existing ones keep working.
        // The owner's own «off» answers first: a hidden section sells no tariff.
        const denied = await sectionDenial(admin, bizId, 'promotions') ?? await planFeatureDenial(admin, bizId, 'promotions');
        if (denied) return denied;
        const result = await createBranchPromotion({
            admin,
            branchId,
            bizId,
            body: parsed.body,
        });

        if (!result.ok) {
            return createErrorResponse(result.error, result.message, result.details, result.status);
        }

        return createSuccessResponse(result.payload);
    });
}
