import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { planFeatureDenial } from '@/lib/billing/planAccess';
import { deleteBranchPromotion, updateBranchPromotion } from '@/lib/branchPromotionService';
import { readPromotionBody } from '@/lib/branchPromotionsHttpService';
import { getRouteParamUuid } from '@/lib/routeParams';
import { sectionDenial } from '@/lib/sections/businessSections';
import { withManagerContext } from '@/lib/withManagerContext';

export async function runUpdateBranchPromotionHttp(
    req: Request,
    context: unknown,
): Promise<NextResponse> {
    const branchId = await getRouteParamUuid(context, 'branchId');
    const promotionId = await getRouteParamUuid(context, 'promotionId');

    return withManagerContext(req, 'BranchPromotion', async ({ admin, bizId }) => {
        const parsed = await readPromotionBody(req);
        if (!parsed.ok) return parsed.response;
        const result = await updateBranchPromotion({
            admin,
            branchId,
            promotionId,
            bizId,
            body: parsed.body,
            // R8: switching a promotion on or changing its type or params needs the plan, like creating one.
            // While the owner keeps «Акции» off neither is possible; texts, switching off and deleting are.
            planDenial: async () => await sectionDenial(admin, bizId, 'promotions') ?? planFeatureDenial(admin, bizId, 'promotions'),
        });

        if (!result.ok) {
            if ('denied' in result) return result.denied;
            return createErrorResponse(result.error, result.message, result.details, result.status);
        }

        return createSuccessResponse(result.payload);
    });
}

export async function runDeleteBranchPromotionHttp(
    req: Request,
    context: unknown,
): Promise<NextResponse> {
    const branchId = await getRouteParamUuid(context, 'branchId');
    const promotionId = await getRouteParamUuid(context, 'promotionId');

    return withManagerContext(req, 'BranchPromotion', async ({ admin, bizId }) => {
        const result = await deleteBranchPromotion({
            admin,
            branchId,
            promotionId,
            bizId,
        });

        if (!result.ok) {
            return createErrorResponse(result.error, result.message, undefined, result.status);
        }

        return createSuccessResponse(undefined, result.payload?.archived ? { archived: true } : undefined);
    });
}
