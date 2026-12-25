import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { runStaffCreateFromUser } from '@/lib/staffCreateFromUserService';
import { getServiceClient } from '@/lib/supabaseService';

type Body = {
  user_id: string;
  branch_id: string;
  is_active?: boolean;
  /** Invite the account to this existing card without an account instead of a new card. */
  staff_id?: string | null;
  /** Services and the week of the branch for a new card (newCardSetup.ts); an existing card keeps its own. */
  service_ids?: string[] | null;
  schedule?: 'branch' | null;
};

export async function runStaffCreateFromUserHttp(req: Request): Promise<NextResponse> {
  const { bizId, userId } = await getBizContextForManagers();

  let body: Body;
  try {
    body = await req.json();
  } catch (error) {
    logError('StaffCreateFromUser', 'Error parsing JSON', error);
    return createErrorResponse('validation', 'Неверный формат JSON', undefined, 400);
  }

  const result = await runStaffCreateFromUser({
    admin: getServiceClient(),
    bizId,
    invitedBy: userId ?? null,
    body,
  });

  if (!result.ok) {
    return createErrorResponse(result.error, result.message, result.details, result.status);
  }

  // The card is linked only when the person accepts the invitation (API-06).
  return createSuccessResponse(result.data, { message: result.message });
}
