import { ApiError } from '@shared-client/api';

import { apiRequest } from '../../../lib/api';
import { guestChatToken, keepGuestChatToken } from '../../../lib/assistant/chatHistory';
import { postSse, type SseRequest, type SseResult } from '../../../lib/assistant/streamSse';

/**
 * «Записаться в чате» on the salon page (docs/assistant/ASSISTANT.md §v3, contracts in docs/api/BOOKING_AND_CATALOG.md):
 * the salon comes from the slug, the client from the app's Bearer token, as on the website's /b/[slug].
 */
export const CLIENT_CHAT_LIMITS = { maxMessageChars: 500, maxHistoryMessages: 8, maxHistoryChars: 1000 } as const;

/** The guest's key; after signing in it still goes with a card prepared before that. */
function guestHeader(): Record<string, string> {
    const token = guestChatToken();
    return token ? { 'X-Kezek-Chat-Guest': token } : {};
}

const base = (slug: string) => `/api/public/salons/${encodeURIComponent(slug)}/assistant`;

/** guest: a visitor without an account may write (otherwise they sign in first); whatsappUrl: «Записаться через WhatsApp» (docs/assistant/WHATSAPP_ASSISTANT.md), the salon's wa.me link or null. */
export type ClientChatStatus = { enabled: boolean; viewer: string | null; guest: boolean; whatsappUrl: string | null;
    /** «Позвать сотрудника» (§v7): may a person be called here, and is this client already talking to one. */
    staffChat: { enabled: boolean; open: boolean } };

/** Only a wa.me link with the prefilled text is opened (never an arbitrary URL from the response). */
export function isWhatsAppUrl(value: unknown): value is string {
    return typeof value === 'string' && /^https:\/\/wa\.me\/[1-9]\d{7,14}\?text=[^\s"'<>]{1,600}$/.test(value);
}

export const clientChatKeys = {
    /** locale: the WhatsApp link carries its first message in the app language, so a switch needs a new link. */
    status: (slug: string, userId: string | null, locale: string) => ['client-chat', slug, userId ?? 'guest', locale] as const,
};

/**
 * GET …/assistant → {enabled, viewer, whatsapp_url}. Throws when it could not be read (no connection, or enabled: null). That says nothing about who
 * is looking, so the salon page keeps the answer it had, or shows no chat, and the conversations of this app run are not dropped.
 */
export async function fetchClientChatStatus(slug: string): Promise<ClientChatStatus> {
    const json = await apiRequest<{ enabled?: boolean | null; viewer?: string | null; guest_token?: string | null; whatsapp_url?: string | null; staff_chat?: { enabled?: boolean; open?: boolean } | null }>(base(slug));
    if (typeof json?.enabled !== 'boolean') throw new Error('CLIENT_CHAT_STATUS_UNREAD');
    const viewer = typeof json.viewer === 'string' && /^[0-9a-f]{8,64}$/.test(json.viewer) ? json.viewer : null;
    return { enabled: json.enabled, viewer, guest: !viewer && keepGuestChatToken(json.guest_token) !== null, whatsappUrl: isWhatsAppUrl(json.whatsapp_url) ? json.whatsapp_url : null,
        staffChat: { enabled: json.staff_chat?.enabled === true, open: !!viewer && json.staff_chat?.open === true } };
}

export type HomeChatPlace = { slug: string; name: string; address: string | null };

/** «Напишите, куда и когда хотите записаться» on Home (docs/assistant/ASSISTANT.md §v6): is there a business to find. */
export async function fetchHomeChatStatus(): Promise<boolean> {
    try {
        return (await apiRequest<{ enabled?: boolean }>('/api/public/assistant'))?.enabled === true;
    } catch {
        return false;
    }
}

/** previous: what became of «the same place as last time»; null when the person did not ask for it. */
export type HomeChatAnswer = { places: HomeChatPlace[]; previous: 'found' | 'none' | 'sign_in' | null };

/** The businesses that fit the person's own words. Throws ApiError with the server's reason. */
export async function findHomeChatPlaces(text: string): Promise<HomeChatAnswer> {
    const json = await apiRequest<{ businesses?: HomeChatPlace[]; previous?: HomeChatAnswer['previous'] }>('/api/public/assistant/find', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
    });
    if (!Array.isArray(json?.businesses)) throw new Error('HOME_CHAT_INVALID_ANSWER');
    return { places: json.businesses, previous: json.previous ?? null };
}

export function streamClientChat(
    slug: string,
    body: { messages: { role: 'user' | 'assistant'; content: string }[]; locale: string; staff_button?: boolean },
    handlers: Pick<SseRequest, 'onFrame' | 'signal'>,
): Promise<SseResult> {
    return postSse({ path: `${base(slug)}/chat`, body, headers: guestHeader(), ...handlers });
}

export type ClientDraftAnswer = {
    ok?: boolean;
    booking_id?: string;
    /** Who takes the client: with nobody chosen it may be another master than the card named. */
    staff_name?: string;
    error?: string;
    message?: string;
    details?: { booking_id?: string | null } | null;
};

async function postDraft(path: string, body: { client_phone?: string } = {}): Promise<ClientDraftAnswer> {
    try {
        return await apiRequest<ClientDraftAnswer>(path, { method: 'POST', headers: guestHeader(), body: JSON.stringify(body) });
    } catch (error) {
        // A 4xx/5xx with a JSON body is an answer: its code decides the card.
        if (error instanceof ApiError && error.status && error.details && typeof error.details === 'object') {
            return error.details as ClientDraftAnswer;
        }
        throw error;
    }
}

/**
 * «Записаться»: the salon page's own booking command on the server; the idempotency key is the draft id. phone: typed on the
 * card after client_phone_required.
 */
export function confirmClientDraft(slug: string, draftId: string, phone?: string): Promise<ClientDraftAnswer> {
    return postDraft(`${base(slug)}/drafts/${encodeURIComponent(draftId)}/confirm`, phone ? { client_phone: phone } : {});
}

/** «Изменить»: the draft can no longer be booked. */
export function cancelClientDraft(slug: string, draftId: string): Promise<ClientDraftAnswer> {
    return postDraft(`${base(slug)}/drafts/${encodeURIComponent(draftId)}/cancel`);
}
