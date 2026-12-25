import { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { getBizContextForManagers } from '@/lib/authBiz';
import { logError } from '@/lib/log';
import { runStaffCreate } from '@/lib/staffCreateService';
import { getServiceClient } from '@/lib/supabaseService';

type Body = {
  full_name: string;
  email?: string | null;
  phone?: string | null;
  branch_id: string;
  is_active: boolean;
  /** Services of the branch the master does, and `'branch'`: the week of the branch as the master's. Both optional (newCardSetup.ts). */
  service_ids?: string[] | null;
  schedule?: 'branch' | null;
};

export async function runStaffCreateHttp(req: Request): Promise<NextResponse> {
  const { supabase, userId, bizId } = await getBizContextForManagers();

  let body: Body;
  try {
    body = await req.json();
  } catch (error) {
    logError('StaffCreate', 'Error parsing JSON', error);
    return createErrorResponse('validation', 'Неверный формат JSON', undefined, 400);
  }

  const result = await runStaffCreate({
    supabase,
    admin: getServiceClient(),
    userId,
    bizId,
    body,
  });

  if (!result.ok) {
    return createErrorResponse(result.error, result.message, result.details, result.status);
  }

  return createSuccessResponse(result.data);
}
