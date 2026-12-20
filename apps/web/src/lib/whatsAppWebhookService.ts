import { getWhatsAppPhoneNumberId } from '@/lib/env';
import { logError } from '@/lib/log';
import { createOutboxAdminClient } from '@/lib/notifications/outboxStore';
import type { DbClient, DbQueryClient } from '@/lib/supabaseTypes';
import { recordWhatsAppCodeStatuses } from '@/lib/whatsAppCodeDelivery';
import { whatsAppAssistantReady } from '@/lib/whatsappAssistant/config';
import { parseAssistantInbound } from '@/lib/whatsappAssistant/parse';
import { createWhatsAppAssistantStore } from '@/lib/whatsappAssistant/store';
import { parseWhatsAppDeliveryFailures, parseWhatsAppDeliveryStatuses, parseWhatsAppInboxBody } from '@/lib/whatsappInbox/parse';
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
    const statuses = parseWhatsAppDeliveryStatuses(body, receiver);
    if (!messages.length && !statuses.length) return { assistantTaken: 0 };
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
        const { data: recorded, error } = await admin.rpc('record_booking_notification_provider_failures', { p_failures: failures })
            .abortSignal(AbortSignal.timeout(5000));
        if (error) throw new Error('WHATSAPP_DELIVERY_FAILURE_NOT_RECORDED');
        // The rest are not booking notifications: a sign-in code or a chat reply that Meta accepted and then did not
        // deliver (B-019), or a repeated callback. Only Meta's codes: never the number or the message id.
        const unmatched = failures.length - (typeof recorded === 'number' ? recorded : 0);
        if (unmatched > 0) {
            logError('WhatsAppWebhook', 'Meta did not deliver a message (sign-in code or chat reply)', {
                unmatched, reported: failures.length, codes: [...new Set(failures.map((failure) => failure.error_code))].slice(0, 10),
            });
        }
    }
    await recordWhatsAppCodeStatuses(admin as unknown as Pick<DbClient, 'rpc'>, statuses);
    return { assistantTaken: taken.size };
}
