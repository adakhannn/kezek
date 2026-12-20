/**
 * «QR для отзыва» (audit P28): the master shows the client a QR of the review link right at the visit, so the
 * request does not depend on a channel reaching the client. The link is the same /r/<token> as the request
 * (docs/REVIEW_REQUESTS.md): issue_review_request_token keeps only the hash, at most five per booking, 14 days.
 */
import { managerAccessToBusiness } from '@/lib/businessManagerAccess';
import { getSiteOrigin } from '@/lib/env';
import { createReviewToken, reviewLink } from '@/lib/reviewRequests/reviewToken';
import type { DbClient } from '@/lib/supabaseTypes';

type Admin = Pick<DbClient, 'from' | 'rpc'>;

export type ReviewLinkResult =
    | { ok: true; url: string; expiresAt: string }
    | { ok: false; reason: 'not_found' | 'forbidden' | 'not_paid' | 'reviewed' | 'limit' };

type Row = { id: string; biz_id: string; status: string; staff: { user_id: string | null } | null };

export async function createReviewLinkOnSite(admin: Admin, bookingId: string, userId: string): Promise<ReviewLinkResult> {
    const { data: booking, error } = await admin.from('bookings')
        .select('id, biz_id, status, staff:staff!bookings_staff_id_fkey(user_id)').eq('id', bookingId).maybeSingle<Row>();
    if (error) throw error;
    if (!booking) return { ok: false, reason: 'not_found' };
    const ownVisit = Boolean(booking.staff?.user_id) && booking.staff?.user_id === userId;
    if (!ownVisit && await managerAccessToBusiness(admin as never, userId, booking.biz_id) !== 'manager') return { ok: false, reason: 'forbidden' };
    // The link page accepts only a visit marked done (review_request_booking, 20261212090100).
    if (booking.status !== 'paid') return { ok: false, reason: 'not_paid' };
    const { data: review, error: reviewError } = await admin.from('reviews').select('id').eq('booking_id', bookingId).maybeSingle();
    if (reviewError) throw reviewError;
    if (review) return { ok: false, reason: 'reviewed' };

    const { token, hash } = createReviewToken();
    const { data: expiresAt, error: issueError } = await admin.rpc('issue_review_request_token', { p_booking_id: bookingId, p_token_hash: hash });
    if (issueError) {
        if (String(issueError.message ?? '').includes('REVIEW_TOKEN_LIMIT')) return { ok: false, reason: 'limit' };
        throw issueError;
    }
    return { ok: true, url: reviewLink(getSiteOrigin(), token), expiresAt: String(expiresAt) };
}
