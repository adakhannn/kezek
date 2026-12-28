import type { NextResponse } from 'next/server';

import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { businessMismatchResponse } from '@/lib/assistant/requestedBusiness';
import { getBizContextForManagers } from '@/lib/authBiz';
import { runSelfStaffCard } from '@/lib/staffSelfCardService';
import { getServiceClient } from '@/lib/supabaseService';

/** POST /api/staff/self: the owner's own staff card in the current business («Я тоже работаю мастером»). */
export async function runSelfStaffCardHttp(req: Request): Promise<NextResponse> {
    const { userId, bizId, business } = await getBizContextForManagers();
    const mismatch = businessMismatchResponse(req, bizId);
    if (mismatch) return mismatch;

    // The body is optional: { branch_id } picks the branch of a new card, { set_up: true } gives it every service and the week of the branch.
    const body = (await req.json().catch(() => null)) as { branch_id?: unknown; set_up?: unknown } | null;
    const branchId = (typeof body?.branch_id === 'string' && body.branch_id.trim()) || null;

    const result = await runSelfStaffCard({
        admin: getServiceClient(),
        bizId,
        userId,
        business: business ? { id: business.id, owner_id: business.owner_id ?? null } : null,
        branchId,
        setUp: body?.set_up === true,
    });
    if (!result.ok) {
        return createErrorResponse(result.error, result.message, result.details, result.status);
    }
    return createSuccessResponse(result.data);
}
