import { getWhatsAppPhoneNumberId } from '@/lib/env';
import { createOutboxAdminClient } from '@/lib/notifications/outboxStore';
import type { DbQueryClient } from '@/lib/supabaseTypes';
import { whatsAppAssistantReady } from '@/lib/whatsappAssistant/config';
import { parseAssistantInbound } from '@/lib/whatsappAssistant/parse';
import { createWhatsAppAssistantStore } from '@/lib/whatsappAssistant/store';
import { parseWhatsAppDeliveryFailures, parseWhatsAppInboxBody } from '@/lib/whatsappInbox/parse';
import { createWhatsAppInboxStore } from '@/lib/whatsappInbox/store';

/**
 * Receive only. Commands and replies are executed by the separately enabled durable workers.
 * With «Запись через WhatsApp» deployed (docs/assistant/WHATSAPP_ASSISTANT.md) the assistant takes its messages first
 * (whatsapp_assistant_receive decides: free text, salon codes, STOP, its buttons, and anything from a number in an
 * assistant conversation); the rest goes to the existing inbox exactly as before. Answers how many the assistant took, so
 * the HTTP layer starts its worker after answering Meta.
 */
export async function processWhatsAppWebhookBody(body: unknown): Promise<{ assistantTaken: number }> {
    const receiver = getWhatsAppPhoneNumberId();
    if (!/^\d{1,32}$/.test(receiver)) throw new Error('INBOX_RECEIVER_NOT_CONFIGURED');
    const messages = parseWhatsAppInboxBody(body, receiver);
    const failures = parseWhatsAppDeliveryFailures(body, receiver);
    if (!messages.length && !failures.length) return { assistantTaken: 0 };
    const admin = createOutboxAdminClient();
    let taken = new Set<string>();
    if (messages.length && whatsAppAssistantReady()) {
        taken = await createWhatsAppAssistantStore(admin as unknown as DbQueryClient).receive(parseAssistantInbound(body, receiver));
    }
    const rest = messages.filter((message) => !taken.has(message.message_id));
    if (rest.length) await createWhatsAppInboxStore(admin).receive(receiver, rest);
    // A failed status marks the matching booking outbox receipt failed (R25-07). Idempotent: a
    // database error answers 503 and Meta redelivers the callback.
    if (failures.length) {
        const { error } = await admin.rpc('record_booking_notification_provider_failures', { p_failures: failures })
            .abortSignal(AbortSignal.timeout(5000));
        if (error) throw new Error('WHATSAPP_DELIVERY_FAILURE_NOT_RECORDED');
    }
    return { assistantTaken: taken.size };
}
