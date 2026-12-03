import { apiRequest } from '../../lib/api';

/**
 * The review request link (docs/REVIEW_REQUESTS.md, docs/api/CLIENT_AND_AUTH_FLOWS.md «Просьба об отзыве
 * после визита»): three anonymous routes, the token only in the JSON body. Any invalid, expired or used
 * link answers one neutral `invalid`.
 */

/** 32 random bytes in base64url: 43 characters. Anything else is not sent anywhere. */
export const REVIEW_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function isReviewToken(value: unknown): value is string {
    return typeof value === 'string' && REVIEW_TOKEN.test(value);
}

/** The comment limit of the server, counted after trimming. */
export const REVIEW_COMMENT_MAX = 1000;

export type ReviewRequestService = { name_ru: string | null; name_ky: string | null; name_en: string | null };

export type ReviewRequestView =
    | { state: 'invalid' }
    | {
          state: 'open' | 'reviewed';
          bookingId: string;
          startAt: string;
          endAt: string;
          timezone: string | null;
          businessName: string | null;
          branchName: string | null;
          staffName: string | null;
          service: ReviewRequestService | null;
      };

export type ReviewSubmitState = 'submitted' | 'reviewed' | 'invalid';
export type ReviewOptOutState = 'opted_out' | 'invalid';

type Envelope<T> = { ok?: boolean; data?: T };

async function post<T extends { state?: unknown }>(endpoint: string, body: Record<string, unknown>): Promise<T> {
    const response = await apiRequest<Envelope<T>>(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!response?.ok || !response.data || typeof response.data.state !== 'string') {
        throw new Error('Unexpected review request response');
    }
    return response.data;
}

export const reviewRequestApi = {
    view: async (token: string): Promise<ReviewRequestView> => {
        if (!isReviewToken(token)) return { state: 'invalid' };
        const data = await post<ReviewRequestView>('/api/review-requests/view', { token });
        return data.state === 'open' || data.state === 'reviewed' ? data : { state: 'invalid' };
    },
    submit: async (token: string, rating: number, comment: string): Promise<ReviewSubmitState> => {
        const trimmed = comment.trim();
        const data = await post<{ state: ReviewSubmitState }>('/api/review-requests/submit', {
            token,
            rating,
            comment: trimmed ? trimmed : null,
        });
        return data.state === 'submitted' || data.state === 'reviewed' ? data.state : 'invalid';
    },
    optOut: async (token: string): Promise<ReviewOptOutState> => {
        const data = await post<{ state: ReviewOptOutState }>('/api/review-requests/opt-out', { token });
        return data.state === 'opted_out' ? 'opted_out' : 'invalid';
    },
};

/** The service name in the app language, Russian as the fallback. */
export function reviewServiceName(service: ReviewRequestService | null, locale: 'ru' | 'ky' | 'en'): string | null {
    if (!service) return null;
    if (locale === 'ky' && service.name_ky) return service.name_ky;
    if (locale === 'en' && service.name_en) return service.name_en;
    return service.name_ru || null;
}
