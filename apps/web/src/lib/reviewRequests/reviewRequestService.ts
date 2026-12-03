import { z } from 'zod';

import { REVIEW_TOKEN_PATTERN, hashReviewToken } from './reviewToken';

import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { DATABASE_FAILURE_MESSAGES, databaseFailure } from '@/lib/apiErrorHandler';
import type { DbRpcClient } from '@/lib/supabaseTypes';

/** The longest comment of a review left by link (also enforced by submit_review_by_token). */
export const REVIEW_COMMENT_MAX = 1000;

const tokenField = z.string().max(100);

/** POST /api/review-requests/view and /opt-out: `{token}`. */
export const reviewRequestTokenSchema = z.object({ token: tokenField }).strict();

/** POST /api/review-requests/submit: `{token, rating 1..5, comment?}`; the comment is trimmed, empty = none. */
export const reviewRequestSubmitSchema = z.object({
    token: tokenField,
    rating: z.number({ message: serverBookingRu['server.booking.reviewRatingInvalid'] }).int(serverBookingRu['server.booking.reviewRatingInvalid'])
        .min(1, serverBookingRu['server.booking.reviewRatingInvalid']).max(5, serverBookingRu['server.booking.reviewRatingInvalid']),
    comment: z.string().max(REVIEW_COMMENT_MAX * 4, serverBookingRu['server.booking.reviewCommentTooLong'])
        .transform(value => value.trim())
        .refine(value => [...value].length <= REVIEW_COMMENT_MAX, serverBookingRu['server.booking.reviewCommentTooLong'])
        .nullable().optional(),
}).strict();

export type ReviewRequestService = { name_ru: string; name_ky: string | null; name_en: string | null };

/**
 * What a review link shows. Every unknown, expired, malformed or foreign token is `{state:'invalid'}`
 * and nothing else, so a link cannot be probed for the existence of a booking.
 */
export type ReviewRequestView =
    | { state: 'invalid' }
    | {
        state: 'open' | 'reviewed';
        bookingId: string;
        startAt: string;
        endAt: string;
        timezone: string;
        businessName: string | null;
        branchName: string | null;
        staffName: string | null;
        service: ReviewRequestService | null;
    };

export type ReviewSubmitState = 'submitted' | 'reviewed' | 'invalid';
export type ReviewOptOutState = 'opted_out' | 'invalid';

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : null);

function hashOrNull(token: string): string | null {
    return REVIEW_TOKEN_PATTERN.test(token) ? hashReviewToken(token) : null;
}

type ReviewRpc = 'review_request_by_token' | 'submit_review_by_token' | 'opt_out_review_requests_by_token' | 'review_request_stats';

/** One service-role RPC of migration 20261212090100; a database error never reaches the client as is. */
async function call(admin: DbRpcClient, fn: ReviewRpc, args: Record<string, unknown>): Promise<Row> {
    const { data, error } = await admin.rpc(fn, args as never);
    if (error) throw databaseFailure(error, DATABASE_FAILURE_MESSAGES.internal);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('REVIEW_REQUEST_UNEXPECTED_RESULT');
    return data as Row;
}

export async function readReviewRequest(admin: DbRpcClient, token: string): Promise<ReviewRequestView> {
    const hash = hashOrNull(token);
    if (!hash) return { state: 'invalid' };
    const row = await call(admin, 'review_request_by_token', { p_token_hash: hash });
    if (row.state !== 'open' && row.state !== 'reviewed') return { state: 'invalid' };
    const service = row.service && typeof row.service === 'object' ? row.service as Row : null;
    return {
        state: row.state,
        bookingId: String(row.booking_id),
        startAt: String(row.start_at),
        endAt: String(row.end_at),
        timezone: text(row.timezone) ?? 'Asia/Bishkek',
        businessName: text(row.business_name),
        branchName: text(row.branch_name),
        staffName: text(row.staff_name),
        service: service ? { name_ru: String(service.name_ru ?? ''), name_ky: text(service.name_ky), name_en: text(service.name_en) } : null,
    };
}

export async function submitReviewRequest(admin: DbRpcClient, input: { token: string; rating: number; comment?: string | null }): Promise<ReviewSubmitState> {
    const hash = hashOrNull(input.token);
    if (!hash) return 'invalid';
    const row = await call(admin, 'submit_review_by_token', {
        p_token_hash: hash, p_rating: input.rating, p_comment: input.comment?.trim() || null,
    });
    return row.state === 'submitted' || row.state === 'reviewed' ? row.state : 'invalid';
}

export async function optOutReviewRequests(admin: DbRpcClient, token: string): Promise<ReviewOptOutState> {
    const hash = hashOrNull(token);
    if (!hash) return 'invalid';
    const row = await call(admin, 'opt_out_review_requests_by_token', { p_token_hash: hash });
    return row.state === 'opted_out' ? 'opted_out' : 'invalid';
}

/** «За 30 дней: попросили N, ответили M» of the cabinet home; null when it cannot be read. */
export type ReviewRequestStats = { asked: number; answered: number; days: number };

export async function readReviewRequestStats(admin: DbRpcClient, bizId: string, days = 30): Promise<ReviewRequestStats> {
    const row = await call(admin, 'review_request_stats', { p_biz_id: bizId, p_days: days });
    const asked = Number(row.asked);
    const answered = Number(row.answered);
    if (!Number.isInteger(asked) || !Number.isInteger(answered)) throw new Error('REVIEW_REQUEST_UNEXPECTED_RESULT');
    return { asked, answered, days };
}
