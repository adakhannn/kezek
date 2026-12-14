import { ApiError } from '@shared-client/api';

import { apiRequest } from '../../../lib/api';
import { postSse, type SseRequest, type SseResult } from '../../../lib/assistant/streamSse';
import { ensureCurrentBusiness } from '../currentBusiness';

/**
 * «Помощник» of the business (docs/assistant/ASSISTANT.md, contracts in docs/api/BUSINESS_WORKFLOWS.md): the web
 * cabinet's routes, which act on the user's current business, so every call first makes the app's business current.
 * Owner, admin and manager; the server checks again.
 */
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

export async function fetchAssistantQuota(bizId: string): Promise<AssistantQuota> {
    await ensureCurrentBusiness(bizId);
    const json = await apiRequest<Partial<AssistantQuota> & { ok?: boolean }>('/api/dashboard/assistant/quota');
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
        await ensureCurrentBusiness(bizId);
    } catch {
        return { kind: 'network' };
    }
    return postSse({ path: '/api/dashboard/assistant/chat', body, ...handlers });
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

async function postDraft(bizId: string, path: string, body?: unknown): Promise<DraftAnswer> {
    await ensureCurrentBusiness(bizId);
    try {
        return await apiRequest<DraftAnswer>(path, { method: 'POST', body: JSON.stringify(body ?? {}) });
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
        contact ? { client_phone: contact.phone, client_name: contact.name } : {});
}

/** «Изменить/Отмена»: the draft can no longer be booked. */
export function cancelAssistantDraft(bizId: string, draftId: string): Promise<DraftAnswer> {
    return postDraft(bizId, `/api/dashboard/assistant/drafts/${encodeURIComponent(draftId)}/cancel`);
}
