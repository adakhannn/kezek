import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { nullableArg, type DbQueryClient } from '@/lib/supabaseTypes';
import type { Json } from '@/types/supabase';

/**
 * Data access of the booking chats in messengers (20261231130000_whatsapp_assistant.sql). Every call is the service role
 * and every table is service-only (RLS on, no client grants). Errors surface as BookingChatStoreError with a code, never the
 * database text. The names keep «whatsapp_assistant»: the live WhatsApp code calls them.
 */

export class BookingChatStoreError extends Error {
    constructor(readonly code: string) { super(code); this.name = 'BookingChatStoreError'; }
}

export type InboundLease = {
    id: string;
    lease_token: string;
    attempts: number;
    phone_hash: string;
    sender: string | null;
    /** contact: a shared number (Telegram), message_text = the number when it is the sender's own. */
    kind: 'text' | 'button' | 'other' | 'contact';
    message_text: string | null;
    button_id: string | null;
    profile_name: string | null;
    provider_timestamp: string;
    /** Replies already worked out by an earlier attempt (sent as they are, the model is not asked again). */
    replies: ChatPayload[] | null;
};

/** A provider message body as the channel built it (Cloud API message, Bot API sendMessage). */
export type ChatPayload = Record<string, unknown>;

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
    | { kind: 'refused'; reason: 'disabled' | 'quota' | 'cost_cap' | 'client_busy' | 'salon_busy' | 'client_month' | 'client_day' | 'new_chats' }
    | { kind: 'unavailable' };

export type DraftClaim =
    | { outcome: 'claimed'; retry: boolean; bizId: string; clientId: string | null; payload: unknown; summary: unknown; contact: { phone: string; name: string; secret: string } | null }
    | { outcome: 'confirmed'; bookingId: string; bizId: string; clientId: string | null; summary: unknown }
    /**
     * A messenger that gives no number, and nobody to call: a guest, or an account without a number of its own (clientId,
     * 20261231670000). It must be shared first, the draft waits.
     */
    | { outcome: 'contact_required'; bizId: string; clientId: string | null }
    | { outcome: 'not_found' | 'expired' | 'cancelled' | 'busy' | 'disabled' };

export type SharedContact = { outcome: 'attached'; draftId: string } | { outcome: 'expired' | 'none' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCALES: readonly ReportsLocale[] = ['ru', 'ky', 'en'];
const KNOWN_ERRORS = ['WHATSAPP_ASSISTANT_LEASE_LOST', 'WHATSAPP_ASSISTANT_REPLY_STARTED', 'WHATSAPP_ASSISTANT_DISABLED', 'WHATSAPP_ASSISTANT_ARGUMENT_INVALID'];
const row = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
/** A database without the migration (function or table missing): SCHEMA_MISSING, the caller decides what that means. */
const MISSING_SCHEMA = ['PGRST202', '42883', '42P01'];

function salonOf(value: unknown): SalonRef | null {
    const r = row(value);
    if (!r || typeof r.biz_id !== 'string' || !UUID.test(r.biz_id) || !text(r.slug) || !text(r.name) || !text(r.code)) return null;
    return { biz_id: r.biz_id, slug: r.slug as string, name: r.name as string, code: r.code as string };
}

/**
 * The WhatsApp calls carry no channel (the database default), so they are the same on a database without 20261231150000; any
 * other channel names itself and finds no function there.
 */
export function createBookingChatStore(db: DbQueryClient, channel: 'whatsapp' | 'telegram' = 'whatsapp') {
    const scope = channel === 'whatsapp' ? {} : { p_channel: channel };
    const rpc = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
        const call = db.rpc as unknown as (n: string, a: Record<string, unknown>) => {
            abortSignal(signal: AbortSignal): PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>;
        };
        const { data, error } = await call.call(db, name, args).abortSignal(AbortSignal.timeout(8000));
        if (error && MISSING_SCHEMA.includes(String((error as { code?: string }).code ?? ''))) throw new BookingChatStoreError('WHATSAPP_ASSISTANT_SCHEMA_MISSING');
        if (error) {
            const known = KNOWN_ERRORS.find((code) => (error.message ?? '').includes(code));
            throw new BookingChatStoreError(known ?? 'WHATSAPP_ASSISTANT_DATABASE_FAILED');
        }
        return data;
    };
    const check = (error: { message?: string } | null) => {
        if (error) throw new BookingChatStoreError('WHATSAPP_ASSISTANT_DATABASE_FAILED');
    };

    return {
        rpc,
        claim: async (limit: number): Promise<InboundLease[]> => {
            const data = await rpc('whatsapp_assistant_claim', { p_limit: limit, ...scope });
            if (!Array.isArray(data)) throw new BookingChatStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
            return data.filter((item): item is InboundLease => {
                const r = row(item);
                return !!r && typeof r.id === 'string' && UUID.test(r.id) && typeof r.lease_token === 'string' && typeof r.phone_hash === 'string'
                    && (r.kind === 'text' || r.kind === 'button' || r.kind === 'other' || r.kind === 'contact');
            });
        },
        /** Stores the replies once and answers the ones to send; null = the 24-hour window has closed. */
        beginReply: async (lease: InboundLease, replies: ChatPayload[]): Promise<ChatPayload[] | null> => {
            const data = await rpc('whatsapp_assistant_begin_reply', { p_id: lease.id, p_token: lease.lease_token, p_replies: replies });
            if (data === null) return null;
            if (!Array.isArray(data)) throw new BookingChatStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
            return data as ChatPayload[];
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

        salonByCode: async (code: string) => salonOf(await rpc('whatsapp_assistant_salon_by_code', { p_code: code, ...scope })),
        salon: async (bizId: string) => salonOf(await rpc('whatsapp_assistant_salon', { p_biz: bizId, ...scope })),

        /** The salon can answer in this messenger right now: the salon page button's own rule (whatsapp_assistant_status). */
        salonAvailable: async (bizId: string): Promise<boolean> => row(await rpc('whatsapp_assistant_status', { p_biz: bizId, ...scope }))?.available === true,
        /**
         * Up to 10 salons to choose from: a list (query null) or a search by name. Null = the database has no
         * 20261231140000 yet: the caller keeps the old answer.
         */
        chooseSalons: async (params: { phoneHash: string; clientId: string | null; excludeBizId: string | null; query: string | null }):
        Promise<{ limited: boolean; salons: SalonChoice[] } | null> => {
            let data: unknown;
            try {
                data = await rpc('whatsapp_assistant_choose_salons', {
                    p_phone_hash: params.phoneHash, p_client: nullableArg(params.clientId), p_exclude: nullableArg(params.excludeBizId), p_query: nullableArg(params.query), ...scope,
                });
            } catch (error) {
                if (error instanceof BookingChatStoreError && error.code === 'WHATSAPP_ASSISTANT_SCHEMA_MISSING') return null;
                throw error;
            }
            const r = row(data);
            if (!r || !Array.isArray(r.salons)) throw new BookingChatStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
            // A name of invisible characters only would make Meta refuse the whole list.
            const visible = (value: unknown) => /[^\p{C}\s]/u.test(text(value) ?? '');
            const salons = r.salons.map(row).filter((item): item is Record<string, unknown> => !!item && typeof item.biz_id === 'string' && UUID.test(item.biz_id) && visible(item.name))
                .map((item) => ({ biz_id: item.biz_id as string, name: item.name as string, address: text(item.address), past: item.past === true }));
            return { limited: r.limited === true, salons };
        },

        reserve: async (bizId: string, phoneHash: string): Promise<ReserveResult> => {
            let data: unknown;
            try {
                data = await rpc('whatsapp_assistant_reserve_message', { p_biz: bizId, p_phone_hash: phoneHash, ...scope });
            } catch {
                return { kind: 'unavailable' };
            }
            const r = row(data);
            if (r?.allowed === true && typeof r.usage_id === 'string') return { kind: 'allowed', usageId: r.usage_id };
            const reasons = ['disabled', 'quota', 'cost_cap', 'client_busy', 'salon_busy', 'client_month', 'client_day', 'new_chats'] as const;
            if (r?.allowed === false) return { kind: 'refused', reason: reasons.find((reason) => reason === r.reason) ?? 'quota' };
            return { kind: 'unavailable' };
        },

        createDraft: async (params: { bizId: string; phoneHash: string; clientId: string | null; payload: unknown; summary: unknown;
            contact: { phone: string; name: string; secret: string } | null }): Promise<{ id: string; expires_at: string }> => {
            const data = row(await rpc('whatsapp_assistant_create_draft', {
                p_biz: params.bizId, p_phone_hash: params.phoneHash, p_client: nullableArg(params.clientId),
                p_payload: params.payload, p_summary: params.summary, p_contact: nullableArg(params.contact), ...scope,
            }));
            if (!data || typeof data.id !== 'string' || typeof data.expires_at !== 'string') throw new BookingChatStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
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
                case 'contact_required':
                    if (!bizId) break;
                    return { outcome: 'contact_required', bizId, clientId };
                case 'not_found': case 'expired': case 'cancelled': case 'busy': case 'disabled':
                    return { outcome: r.outcome };
            }
            throw new BookingChatStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
        },
        /** The sender's own number for the draft that asked for it; messageId = the inbox row, so a retry finds the same draft. */
        shareContact: async (phoneHash: string, contact: { phone: string; name: string; secret: string }, messageId: string): Promise<SharedContact> => {
            const r = row(await rpc('telegram_assistant_share_contact', { p_phone_hash: phoneHash, p_contact: contact, p_message: messageId }));
            if (r?.outcome === 'attached' && typeof r.id === 'string' && UUID.test(r.id)) return { outcome: 'attached', draftId: r.id };
            if (r?.outcome === 'expired' || r?.outcome === 'none') return { outcome: r.outcome };
            throw new BookingChatStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
        },
        /** The bookings a sender confirmed from this chat at the business (finished drafts are kept for 30 days). */
        bookedIds: async (phoneHash: string, bizId: string | null): Promise<string[]> => {
            let query = db.from('whatsapp_assistant_drafts').select('booking_id').eq('phone_hash', phoneHash).eq('status', 'confirmed');
            if (bizId) query = query.eq('biz_id', bizId);
            const { data, error } = await query.order('created_at', { ascending: false }).limit(50);
            check(error);
            return (data ?? []).flatMap((item) => (item.booking_id ? [item.booking_id] : []));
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
        /** The proposal still open at the business: what «for another person» is proposed again from. */
        openDraft: async (phoneHash: string, bizId: string, draftId: string | null): Promise<{ payload: unknown; summary: unknown } | null> => {
            let query = db.from('whatsapp_assistant_drafts').select('payload,summary')
                .eq('phone_hash', phoneHash).eq('biz_id', bizId).eq('status', 'proposed').gt('expires_at', new Date().toISOString());
            if (draftId) query = query.eq('id', draftId);
            const { data, error } = await query.order('created_at', { ascending: false }).limit(1);
            check(error);
            return data?.[0] ?? null;
        },
        hasOpenDraft: async (phoneHash: string, bizId: string): Promise<boolean> => {
            const { data, error } = await db.from('whatsapp_assistant_drafts').select('id')
                .eq('phone_hash', phoneHash).eq('biz_id', bizId).eq('status', 'proposed').gt('expires_at', new Date().toISOString()).limit(1);
            check(error);
            return Array.isArray(data) && data.length > 0;
        },
    };
}

/** What the conversation and the worker use; rpc stays with the channel that adds its own calls. */
export type BookingChatStore = Omit<ReturnType<typeof createBookingChatStore>, 'rpc'>;
