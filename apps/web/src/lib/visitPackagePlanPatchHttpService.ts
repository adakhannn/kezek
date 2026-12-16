import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { planFeatureDenial } from '@/lib/billing/planAccess';
import { getRouteParamUuid } from '@/lib/routeParams';
import { sectionDenial } from '@/lib/sections/businessSections';
import { validateRequest } from '@/lib/validation/apiValidation';
import { visitPackagePlanPatchSchema } from '@/lib/validation/schemas';
import {
  isPlanTidyOnlyPatch,
  updateVisitPackagePlan,
} from '@/lib/visitPackagePlansService';
import { withManagerContext } from '@/lib/withManagerContext';

export async function runVisitPackagePlanPatchHttp(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const planId = await getRouteParamUuid(context, 'id');
  const validationResult = await validateRequest(req, visitPackagePlanPatchSchema);
  if (!validationResult.success) {
    return validationResult.response;
  }

  return withManagerContext(req, 'VisitPackagePlanPatch', async ({ admin, bizId }) => {
    // Changing the terms of a plan needs the paid feature, as creating one does; switching it off or renaming it does not.
    if (!isPlanTidyOnlyPatch(validationResult.data)) {
      const denied = await sectionDenial(admin, bizId, 'visit_packages') ?? await planFeatureDenial(admin, bizId, 'visit_packages');
      if (denied) return denied;
    }
    const result = await updateVisitPackagePlan({
      admin,
      planId,
      bizId,
      body: validationResult.data,
    });

    if (!result.ok) {
      return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse(result.data);
  });
}
