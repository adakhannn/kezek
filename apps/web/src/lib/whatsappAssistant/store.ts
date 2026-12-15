import type { AssistantInbound } from './parse';

import { BookingChatStoreError, createBookingChatStore, type ChatPayload, type InboundLease as ChatLease } from '@/lib/bookingChat/store';
import { logError } from '@/lib/log';
import type { DbQueryClient } from '@/lib/supabaseTypes';

/**
 * Data access of «Запись через WhatsApp»: the shared store of the booking chats (src/lib/bookingChat/store.ts) and what only
 * this channel has, the webhook's intake that leaves the rest to the existing inbox.
 */

export { BookingChatStoreError as WhatsAppAssistantStoreError } from '@/lib/bookingChat/store';
export type { Contact, DraftClaim, ReserveResult, SalonChoice, SalonRef, StoredTurn } from '@/lib/bookingChat/store';

/** A Cloud API message body (messaging_product, to, type text | interactive). */
export type WhatsAppPayload = ChatPayload & { messaging_product: 'whatsapp'; to: string; type: 'text' | 'interactive' };
export type InboundLease = Omit<ChatLease, 'replies'> & { replies: WhatsAppPayload[] | null };

let missingSchemaLogged = false;

/** Logs the missing migration once per server instance (the webhook and the cron both hit it). */
export function reportWhatsAppAssistantSchemaMissing(): void {
    if (missingSchemaLogged) return;
    missingSchemaLogged = true;
    logError('WhatsAppAssistant', 'Assistant tables are missing (migration 20261231130000 not applied); messages go to the inbox');
}

export function createWhatsAppAssistantStore(db: DbQueryClient) {
    const { rpc, ...store } = createBookingChatStore(db);
    return {
        ...store,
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
                if (!(error instanceof BookingChatStoreError) || error.code !== 'WHATSAPP_ASSISTANT_SCHEMA_MISSING') throw error;
                reportWhatsAppAssistantSchemaMissing();
                return new Set();
            }
            if (!Array.isArray(data) || !data.every((id) => typeof id === 'string')) throw new BookingChatStoreError('WHATSAPP_ASSISTANT_INVALID_RESULT');
            return new Set(data as string[]);
        },
    };
}

export type WhatsAppAssistantStore = ReturnType<typeof createWhatsAppAssistantStore>;
