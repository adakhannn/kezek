import { NextResponse } from 'next/server';

import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { accessCheckUnavailableResponse } from '@/lib/adminHttpAccess';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import {
  createBranch,
  type BranchCreateBody,
} from '@/lib/branchCreateService';
import { logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';

export async function runBranchCreateHttp(req: Request): Promise<NextResponse> {
  const { supabase, userId, bizId } = await getBizContextForManagers();
  const mismatch = businessMismatchResponse(req, bizId);
  if (mismatch) return mismatch;

  const superCheck = await checkCurrentUserIsSuperAdmin(supabase, userId);
  const { data: ownedBusiness, error: ownedError } = await supabase
    .from('businesses')
    .select('id')
    .eq('id', bizId)
    .eq('owner_id', userId)
    .maybeSingle();

  const allowed = superCheck.isSuperAdmin || Boolean(ownedBusiness);
  // A failed lookup that could have granted access is "unknown", not "denied".
  if (!allowed && (superCheck.error || ownedError)) {
    logError('BranchCreateHttp', 'Access check failed', {
      superAdminCheckFailed: Boolean(superCheck.error),
      ownerCheckError: ownedError ?? null,
    });
    return accessCheckUnavailableResponse();
  }

  if (!allowed) {
    return createErrorResponse(
      'forbidden',
      serverStaffRu['server.staff.branchCreateForbidden'],
      undefined,
      403,
    );
  }

  const body = (await req.json().catch(() => ({} as BranchCreateBody))) as BranchCreateBody;
  const result = await createBranch({
    admin: getServiceClient(),
    bizId,
    body,
  });

  if (!result.ok) {
    return createErrorResponse(result.error, result.message, undefined, result.status);
  }

  return createSuccessResponse(result.data);
}
