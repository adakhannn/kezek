import { ApiError } from '@shared-client/api';

import { apiRequest } from '../../../lib/api';
import { postSse, type SseRequest, type SseResult } from '../../../lib/assistant/streamSse';
import { ensureCurrentBusiness, refreshCurrentBusiness } from '../currentBusiness';

/**
 * «Помощник» of the business (docs/assistant/ASSISTANT.md, contracts in docs/api/BUSINESS_WORKFLOWS.md): the web
 * cabinet's routes, which act on the user's current business. Every call names the business on screen in
 * `X-Kezek-Biz-Id`; when the current business is another one (switched on the website or another device) the server
 * answers 409 business_mismatch and does nothing. A question and «Записать» first send the app's business as current
 * again (past the cache), so they act on the business the person sees. Owner, admin and manager; the server checks again.
 */
export const BIZ_HEADER = 'X-Kezek-Biz-Id';

export const bizHeaders = (bizId: string): Record<string, string> => ({ [BIZ_HEADER]: bizId });

/**
 * A command of the web cabinet on the business on screen: it is made current first (past the cache) and named in the
 * request, so nothing is written into a business opened meanwhile on the website.
 */
export async function businessCommand<T>(bizId: string, path: string, init: RequestInit & { headers?: Record<string, string> }): Promise<T> {
    await refreshCurrentBusiness(bizId);
    return apiRequest<T>(path, { ...init, headers: { ...init.headers, ...bizHeaders(bizId) } });
}

/** The server's «another business is current» answer, from an ApiError or a JSON body. */
export function isBusinessMismatch(value: unknown): boolean {
    if (value instanceof ApiError) return value.status === 409 && isBusinessMismatch(value.details);
    return !!value && typeof value === 'object' && (value as { error?: unknown }).error === 'business_mismatch';
}
export type AssistantReason = 'quota' | 'cost_cap';

export type AssistantQuota = {
    enabled: boolean;
    used: number;
    quota: number;
    plan_code: string | null;
    resets_at: string | null;
    exhausted_reason: AssistantReason | null;
};

export const assistantKeys = {
    quota: (bizId: string) => ['manage', bizId, 'assistant', 'quota'] as const,
};

/** The history the chat takes: at most 12 earlier messages and the question (ASSISTANT_LIMITS of the website). */
export const ASSISTANT_LIMITS = { maxHistoryMessages: 12, maxQuestionChars: 1000 } as const;

/**
 * The counter. It only reads: it does not make the business current (the Dashboard tile asks it too), the header lets
 * the server refuse an answer about another business (409 business_mismatch, thrown as the ApiError).
 */
export async function fetchAssistantQuota(bizId: string): Promise<AssistantQuota> {
    const json = await apiRequest<Partial<AssistantQuota> & { ok?: boolean }>('/api/dashboard/assistant/quota', { headers: bizHeaders(bizId) });
    if (!json?.ok) throw new Error('Assistant quota was not read');
    return {
        enabled: json.enabled === true,
        used: json.used ?? 0,
        quota: json.quota ?? 0,
        plan_code: json.plan_code ?? null,
        resets_at: json.resets_at ?? null,
        exhausted_reason: json.exhausted_reason === 'quota' || json.exhausted_reason === 'cost_cap' ? json.exhausted_reason : null,
    };
}

export async function streamAssistantChat(
    bizId: string,
    body: { messages: { role: 'user' | 'assistant'; content: string }[]; locale: string },
    handlers: Pick<SseRequest, 'onFrame' | 'signal'>,
): Promise<SseResult> {
    try {
        await refreshCurrentBusiness(bizId);
    } catch {
        return { kind: 'network' };
    }
    if (handlers.signal?.aborted) return { kind: 'aborted' };
    return postSse({ path: '/api/dashboard/assistant/chat', body, headers: bizHeaders(bizId), ...handlers });
}

/** The JSON answer of confirm/cancel, success or failure (the server's error code decides the card). */
export type DraftAnswer = {
    ok?: boolean;
    status?: string;
    booking_id?: string;
    error?: string;
    message?: string;
    details?: { booking_id?: string | null } | null;
};

async function postDraft(bizId: string, path: string, body: unknown, fresh: boolean): Promise<DraftAnswer> {
    await (fresh ? refreshCurrentBusiness(bizId) : ensureCurrentBusiness(bizId));
    try {
        return await apiRequest<DraftAnswer>(path, { method: 'POST', body: JSON.stringify(body ?? {}), headers: bizHeaders(bizId) });
    } catch (error) {
        // A 4xx/5xx with a JSON body is an answer, not a failure: its code decides the card.
        if (error instanceof ApiError && error.status && error.details && typeof error.details === 'object') {
            return error.details as DraftAnswer;
        }
        throw error;
    }
}

/** «Записать»: the only way a booking is made from the assistant (the server books with this person's session). */
export function confirmAssistantDraft(bizId: string, draftId: string, contact: { phone: string; name: string } | null): Promise<DraftAnswer> {
    return postDraft(bizId, `/api/dashboard/assistant/drafts/${encodeURIComponent(draftId)}/confirm`,
        contact ? { client_phone: contact.phone, client_name: contact.name } : {}, true);
}

/** «Изменить/Отмена»: the draft can no longer be booked. */
export function cancelAssistantDraft(bizId: string, draftId: string): Promise<DraftAnswer> {
    return postDraft(bizId, `/api/dashboard/assistant/drafts/${encodeURIComponent(draftId)}/cancel`, {}, false);
}
