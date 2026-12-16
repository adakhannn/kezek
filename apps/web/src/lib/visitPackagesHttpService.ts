import { isUuid } from '@shared-client/validation';
import { NextResponse } from 'next/server';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { planFeatureDenial } from '@/lib/billing/planAccess';
import { getRouteParamUuid } from '@/lib/routeParams';
import { sectionDenial } from '@/lib/sections/businessSections';
import { validateQuery, validateRequest } from '@/lib/validation/apiValidation';
import { cancelVisitPackageSchema, sellVisitPackageSchema, visitPackagesListQuerySchema } from '@/lib/validation/schemas';
import {
  cancelVisitPackage,
  isPackageSold,
  listVisitPackages,
  sellVisitPackage,
} from '@/lib/visitPackagesService';
import { withManagerContext } from '@/lib/withManagerContext';

export async function runListVisitPackagesHttp(req: Request): Promise<NextResponse> {
  const url = new URL(req.url);
  const queryResult = validateQuery(url, visitPackagesListQuerySchema);
  if (!queryResult.success) {
    return queryResult.response;
  }

  return withManagerContext(req, 'VisitPackagesList', async ({ admin, bizId }) => {
    const result = await listVisitPackages({
      admin,
      bizId,
      query: queryResult.data,
    });

    if (!result.ok) {
      return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse(result.data);
  });
}

export async function runSellVisitPackageHttp(
  req: Request,
  context: { params: Promise<{ clientId: string }> },
): Promise<NextResponse> {
  const clientId = await getRouteParamUuid(context, 'clientId');
  // One key per sale attempt (API-11); requests from older pages without it are still accepted.
  const requestId = req.headers.get('idempotency-key')?.trim() || null;
  if (requestId && !isUuid(requestId)) {
    return createErrorResponse('validation', serverBookingRu['server.booking.packageIdempotencyKeyInvalid'], undefined, 400);
  }
  const validationResult = await validateRequest(req, sellVisitPackageSchema);
  if (!validationResult.success) {
    return validationResult.response;
  }

  return withManagerContext(req, 'SellVisitPackage', async ({ admin, bizId, userId }) => {
    // The owner keeps «Пакеты визитов» off: no sale. A retry of a sale made before that still reads its lost answer.
    const off = await sectionDenial(admin, bizId, 'visit_packages');
    if (off) {
      if (!requestId || !await isPackageSold(admin, requestId)) return off;
    } else {
      // Selling packages is a paid feature after tariffs launch; packages already sold are honoured.
      const denied = await planFeatureDenial(admin, bizId, 'visit_packages');
      if (denied) return denied;
    }
    const result = await sellVisitPackage({
      admin,
      bizId,
      clientId,
      body: validationResult.data,
      requestId,
      actorId: userId,
    });

    if (!result.ok) {
      return createErrorResponse(result.error, result.message, result.details, result.status);
    }

    return createSuccessResponse(result.data);
  });
}

/** POST /api/dashboard/visit-packages/[id]/cancel: cancels a sale and refunds it (D2); the refund is computed in SQL. */
export async function runCancelVisitPackageHttp(req: Request, context: unknown): Promise<NextResponse> {
  const packageId = await getRouteParamUuid(context, 'id');
  const validationResult = await validateRequest(req, cancelVisitPackageSchema);
  if (!validationResult.success) {
    return validationResult.response;
  }

  return withManagerContext(req, 'CancelVisitPackage', async ({ admin, bizId, userId }) => {
    // N3: no plan gate. A business that lost the tariff can still refund the packages it sold (a refund is the
    // client's money, not a premium feature); only new sales need the feature.
    const result = await cancelVisitPackage({ admin, bizId, actorId: userId, packageId, body: validationResult.data });
    if (!result.ok) {
      return createErrorResponse(result.error, result.message, result.details, result.status);
    }
    return createSuccessResponse(result.data);
  });
}
