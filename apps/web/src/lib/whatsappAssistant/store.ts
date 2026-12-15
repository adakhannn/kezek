import type { AssistantInbound } from './parse';

import { logError } from '@/lib/log';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { nullableArg, type DbQueryClient } from '@/lib/supabaseTypes';
import type { Json } from '@/types/supabase';

/**
 * Data access of «Запись через WhatsApp» (20261231130000_whatsapp_assistant.sql). Every call is the service role and
 * every table is service-only (RLS on, no client grants). Errors surface as WhatsAppAssistantStoreError with a code, never
 * the database text.
 */

export class WhatsAppAssistantStoreError extends Error {
    constructor(readonly code: string) { super(code); this.name = 'WhatsAppAssistantStoreError'; }
}

export type InboundLease = {
    id: string;
    lease_token: string;
    attempts: number;
    phone_hash: string;
    sender: string | null;
    kind: 'text' | 'button' | 'other';
    message_text: string | null;
    button_id: string | null;
    profile_name: string | null;
    provider_timestamp: string;
    /** Replies already worked out by an earlier attempt (sent as they are, the model is not asked again). */
    replies: WhatsAppPayload[] | null;
};

/** A Cloud API message body (messaging_product, to, type text | interactive). */
export type WhatsAppPayload = Record<string, unknown> & { messaging_product: 'whatsapp'; to: string; type: 'text' | 'interactive' };

export type Contact = {
    phone_hash: string;
    biz_id: string | null;
    locale: ReportsLocale;
    opted_out_at: string | null;
    last_inbound_at: string;
    /** Choosing another salon until this time; undefined on a database without 20261231140000 (then never written). */
    choosing_until?: string | null;
};

/** A row of the «другой салон» list: past = the client's account has booked there. */
export type SalonChoice = { biz_id: string; name: string; address: string | null; past: boolean };

export type SalonRef = { biz_id: string; slug: string; name: string; code: string };

export type StoredTurn = { role: 'user' | 'assistant'; content: string };

export type ReserveResult =
    | { kind: 'allowed'; usageId: string }
    | { kind: 'refused'; reason: 'disabled' | 'quota' | 'cost_cap' | 'client_busy' | 'salon_busy' | 'client_month' | 'client_day' }
    | { kind: 'unavailable' };

export type DraftClaim =
    | { outcome: 'claimed'; retry: boolean; bizId: string; clientId: string | null; payload: unknown; summary: unknown; contact: { phone: string; name: string; secret: string } | null }
    | { outcome: 'confirmed'; bookingId: string; bizId: string; clientId: string | null; summary: unknown }
    | { outcome: 'not_found' | 'expired' | 'cancelled' | 'busy' | 'disabled' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCALES: readonly ReportsLocale[] = ['ru', 'ky', 'en'];
const KNOWN_ERRORS = ['WHATSAPP_ASSISTANT_LEASE_LOST', 'WHATSAPP_ASSISTANT_REPLY_STARTED', 'WHATSAPP_ASSISTANT_DISABLED', 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID'];
const row = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
/** A database without 20261231130000 (function or table missing): the assistant takes nothing, the inbox works as before. */
const MISSING_SCHEMA = ['PGRST202', '42883', '42P01'];
let missingSchemaLogged = false;

/** Logs the missing migration once per server instance (the webhook and the cron both hit it). */
export function reportWhatsAppAssistantSchemaMissing(): void {
    if (missingSchemaLogged) return;
    missingSchemaLogged = true;
    logError('WhatsAppAssistant', 'Assistant tables are missing (migration 20261231130000 not applied); messages go to the inbox');
}

function salonOf(value: unknown): SalonRef | null {
    const r = row(value);
    if (!r || typeof r.biz_id !== 'string' || !UUID.test(r.biz_id) || !text(r.slug) || !text(r.name) || !text(r.code)) return null;
    return { biz_id: r.biz_id, slug: r.slug as string, name: r.name as string, code: r.code as string };
}

export function createWhatsAppAssistantStore(db: DbQueryClient) {
    const rpc = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
        const call = db.rpc as unknown as (n: string, a: Record<string, unknown>) => {
            abortSignal(signal: AbortSignal): PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>;
        };
        const { data, error } = await call.call(db, name, args).abortSignal(AbortSignal.timeout(8000));
        if (error && MISSING_SCHEMA.includes(String((error as { code?: string }).code ?? ''))) throw new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_SCHEMA_MISSING');
        if (error) {
            const known = KNOWN_ERRORS.find((code) => (error.message ?? '').includes(code));
            throw new WhatsAppAssistantStoreError(known ?? 'WHATSAPP_ASSISTANT_DATABASE_FAILED');
        }
        return data;
    };
    const check = (error: { message?: string } | null) => {
        if (error) throw new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_DATABASE_FAILED');
    };

    return {
        /**
         * The ids of the messages the assistant took (the webhook gives the rest to the existing inbox). Without the
         * migration nothing is taken (logged once per instance), so the inbox keeps working.
         */
        receive: async (messages: AssistantInbound[]): Promise<Set<string>> => {
            if (messages.length === 0) return new Set();
            let data: unknown;
            try {
                data = await rpc('whatsapp_assistant_receive', { p_messages: messages });
            } catch (error) {
                if (!(error instanceof WhatsAppAssistantStoreError) || error.code !== 'WHATSAPP_ASSISTANT_SCHEMA_MISSING') throw error;
                reportWhatsAppAssistantSchemaMissing();
                return new Set();
            }
            if (!Array.isArray(data) || !data.every((id) => typeof id === 'string')) throw new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
            return new Set(data as string[]);
        },
        claim: async (limit: number): Promise<InboundLease[]> => {
            const data = await rpc('whatsapp_assistant_claim', { p_limit: limit });
            if (!Array.isArray(data)) throw new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
            return data.filter((item): item is InboundLease => {
                const r = row(item);
                return !!r && typeof r.id === 'string' && UUID.test(r.id) && typeof r.lease_token === 'string' && typeof r.phone_hash === 'string'
                    && (r.kind === 'text' || r.kind === 'button' || r.kind === 'other');
            });
        },
        /** Stores the replies once and answers the ones to send; null = the 24-hour window has closed. */
        beginReply: async (lease: InboundLease, replies: WhatsAppPayload[]): Promise<WhatsAppPayload[] | null> => {
            const data = await rpc('whatsapp_assistant_begin_reply', { p_id: lease.id, p_token: lease.lease_token, p_replies: replies });
            if (data === null) return null;
            if (!Array.isArray(data)) throw new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
            return data as WhatsAppPayload[];
        },
        finish: async (lease: InboundLease, status: 'done' | 'ignored' | 'failed' | 'ambiguous' | 'retry', outcome: string, retryAfter = 0) => {
            await rpc('whatsapp_assistant_finish', {
                p_id: lease.id, p_token: lease.lease_token, p_status: status, p_outcome: outcome.slice(0, 60), p_retry_after: Math.min(3600, Math.max(0, Math.round(retryAfter))),
            });
        },

        contact: async (phoneHash: string): Promise<Contact | null> => {
            const { data, error } = await db.from('whatsapp_assistant_contacts')
                // All columns: naming choosing_until would fail on a database without 20261231140000.
                .select('*').eq('phone_hash', phoneHash).maybeSingle();
            check(error);
            if (!data) return null;
            return {
                phone_hash: data.phone_hash,
                biz_id: data.biz_id,
                locale: LOCALES.find((locale) => locale === data.locale) ?? 'ru',
                opted_out_at: data.opted_out_at,
                last_inbound_at: data.last_inbound_at,
                choosing_until: data.choosing_until,
            };
        },
        saveContact: async (contact: Omit<Contact, 'last_inbound_at'> & { last_inbound_at?: string }) => {
            const { error } = await db.from('whatsapp_assistant_contacts').upsert({
                phone_hash: contact.phone_hash,
                biz_id: contact.biz_id,
                locale: contact.locale,
                opted_out_at: contact.opted_out_at,
                ...(contact.choosing_until !== undefined ? { choosing_until: contact.choosing_until } : {}),
                ...(contact.last_inbound_at ? { last_inbound_at: contact.last_inbound_at } : {}),
                updated_at: new Date().toISOString(),
            }, { onConflict: 'phone_hash' });
            check(error);
        },

        history: async (phoneHash: string, bizId: string): Promise<StoredTurn[]> => {
            const { data, error } = await db.from('whatsapp_assistant_conversations')
                .select('messages').eq('phone_hash', phoneHash).eq('biz_id', bizId).maybeSingle();
            check(error);
            const messages = Array.isArray(data?.messages) ? data.messages as unknown[] : [];
            return messages.map(row).filter((item): item is Record<string, unknown> => !!item
                && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string')
                .map((item) => ({ role: item.role as StoredTurn['role'], content: item.content as string }));
        },
        saveHistory: async (phoneHash: string, bizId: string, messages: StoredTurn[]) => {
            const { error } = await db.from('whatsapp_assistant_conversations').upsert({
                phone_hash: phoneHash, biz_id: bizId, messages: messages as unknown as NonNullable<Json>, updated_at: new Date().toISOString(),
            }, { onConflict: 'phone_hash,biz_id' });
            check(error);
        },
        dropHistory: async (phoneHash: string) => {
            const { error } = await db.from('whatsapp_assistant_conversations').delete().eq('phone_hash', phoneHash);
            check(error);
        },

        salonByCode: async (code: string) => salonOf(await rpc('whatsapp_assistant_salon_by_code', { p_code: code })),
        salon: async (bizId: string) => salonOf(await rpc('whatsapp_assistant_salon', { p_biz: bizId })),

        /** The salon can answer in WhatsApp right now: the salon page button's own rule (whatsapp_assistant_status). */
        salonAvailable: async (bizId: string): Promise<boolean> => row(await rpc('whatsapp_assistant_status', { p_biz: bizId }))?.available === true,
        /**
         * Up to 10 salons to choose from: a list (query null) or a search by name. Null = the database has no
         * 20261231140000 yet: the caller keeps the old answer.
         */
        chooseSalons: async (params: { phoneHash: string; clientId: string | null; excludeBizId: string | null; query: string | null }):
        Promise<{ limited: boolean; salons: SalonChoice[] } | null> => {
            let data: unknown;
            try {
                data = await rpc('whatsapp_assistant_choose_salons', {
                    p_phone_hash: params.phoneHash, p_client: nullableArg(params.clientId), p_exclude: nullableArg(params.excludeBizId), p_query: nullableArg(params.query),
                });
            } catch (error) {
                if (error instanceof WhatsAppAssistantStoreError && error.code === 'WHATSAPP_ASSISTANT_SCHEMA_MISSING') return null;
                throw error;
            }
            const r = row(data);
            if (!r || !Array.isArray(r.salons)) throw new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
            // A name of invisible characters only would make Meta refuse the whole list.
            const visible = (value: unknown) => /[^\p{C}\s]/u.test(text(value) ?? '');
            const salons = r.salons.map(row).filter((item): item is Record<string, unknown> => !!item && typeof item.biz_id === 'string' && UUID.test(item.biz_id) && visible(item.name))
                .map((item) => ({ biz_id: item.biz_id as string, name: item.name as string, address: text(item.address), past: item.past === true }));
            return { limited: r.limited === true, salons };
        },

        reserve: async (bizId: string, phoneHash: string): Promise<ReserveResult> => {
            let data: unknown;
            try {
                data = await rpc('whatsapp_assistant_reserve_message', { p_biz: bizId, p_phone_hash: phoneHash });
            } catch {
                return { kind: 'unavailable' };
            }
            const r = row(data);
            if (r?.allowed === true && typeof r.usage_id === 'string') return { kind: 'allowed', usageId: r.usage_id };
            const reasons = ['disabled', 'quota', 'cost_cap', 'client_busy', 'salon_busy', 'client_month', 'client_day'] as const;
            if (r?.allowed === false) return { kind: 'refused', reason: reasons.find((reason) => reason === r.reason) ?? 'quota' };
            return { kind: 'unavailable' };
        },

        createDraft: async (params: { bizId: string; phoneHash: string; clientId: string | null; payload: unknown; summary: unknown;
            contact: { phone: string; name: string; secret: string } | null }): Promise<{ id: string; expires_at: string }> => {
            const data = row(await rpc('whatsapp_assistant_create_draft', {
                p_biz: params.bizId, p_phone_hash: params.phoneHash, p_client: nullableArg(params.clientId),
                p_payload: params.payload, p_summary: params.summary, p_contact: nullableArg(params.contact),
            }));
            if (!data || typeof data.id !== 'string' || typeof data.expires_at !== 'string') throw new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
            return { id: data.id, expires_at: data.expires_at };
        },
        claimDraft: async (draftId: string, phoneHash: string): Promise<DraftClaim> => {
            const r = row(await rpc('whatsapp_assistant_claim_draft', { p_id: draftId, p_phone_hash: phoneHash }));
            const bizId = typeof r?.biz_id === 'string' ? r.biz_id : null;
            const clientId = typeof r?.client_id === 'string' ? r.client_id : null;
            switch (r?.outcome) {
                case 'claimed': {
                    if (!bizId) break;
                    const contact = row(r.contact);
                    return {
                        outcome: 'claimed', retry: r.retry === true, bizId, clientId, payload: r.payload, summary: r.summary,
                        contact: contact && text(contact.phone) && text(contact.name) && text(contact.secret)
                            ? { phone: contact.phone as string, name: contact.name as string, secret: contact.secret as string } : null,
                    };
                }
                case 'confirmed':
                    if (!bizId || typeof r.booking_id !== 'string') return { outcome: 'not_found' };
                    return { outcome: 'confirmed', bookingId: r.booking_id, bizId, clientId, summary: r.summary };
                case 'not_found': case 'expired': case 'cancelled': case 'busy': case 'disabled':
                    return { outcome: r.outcome };
            }
            throw new WhatsAppAssistantStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
        },
        finishDraft: async (draftId: string, phoneHash: string, bookingId: string | null) => {
            await rpc('whatsapp_assistant_finish_draft', { p_id: draftId, p_phone_hash: phoneHash, p_booking_id: nullableArg(bookingId) });
        },
        cancelDraft: async (draftId: string, phoneHash: string): Promise<string> => {
            const r = row(await rpc('whatsapp_assistant_cancel_draft', { p_id: draftId, p_phone_hash: phoneHash }));
            return typeof r?.outcome === 'string' ? r.outcome : 'not_found';
        },
        cancelOpenDrafts: async (phoneHash: string, bizId: string | null): Promise<number> => {
            const data = await rpc('whatsapp_assistant_cancel_open_drafts', { p_phone_hash: phoneHash, p_biz: nullableArg(bizId) });
            return typeof data === 'number' ? data : 0;
        },
        hasOpenDraft: async (phoneHash: string, bizId: string): Promise<boolean> => {
            const { data, error } = await db.from('whatsapp_assistant_drafts').select('id')
                .eq('phone_hash', phoneHash).eq('biz_id', bizId).eq('status', 'proposed').gt('expires_at', new Date().toISOString()).limit(1);
            check(error);
            return Array.isArray(data) && data.length > 0;
        },
    };
}

export type WhatsAppAssistantStore = ReturnType<typeof createWhatsAppAssistantStore>;
