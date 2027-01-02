import { parseVisitClaim, type VisitClaimState } from '@shared-client/takeClient';

import { hashReviewToken } from '@/lib/reviewRequests/reviewToken';
import type { DbClient } from '@/lib/supabaseTypes';
import { visitClaimSchema } from '@/lib/walkInQueue/walkInQueueSchemas';

/** What the page /v/<key> shows this person. A key of a wrong shape is not asked about. */
export async function readVisitLink(admin: Pick<DbClient, 'rpc'>, token: string, userId: string | null): Promise<VisitClaimState> {
    if (!visitClaimSchema.safeParse({ token }).success) return { status: 'old' };
    const { data, error } = await admin.rpc('visit_claim_state', { p_hash: hashReviewToken(token), p_user: userId as string });
    if (error) throw error;
    return parseVisitClaim(data);
}
