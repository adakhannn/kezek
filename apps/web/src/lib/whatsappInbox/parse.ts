import { createHash } from 'node:crypto';

import type { InboxCommand, IncomingInboxMessage } from './types';

import type { WhatsAppCodeStatus } from '@/lib/whatsAppCodeDelivery';

export class InvalidWhatsAppPayload extends Error {}
const object = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InvalidWhatsAppPayload();
    return value as Record<string, unknown>;
};
const list = (value: unknown, maximum: number): unknown[] => {
    if (!Array.isArray(value) || value.length > maximum) throw new InvalidWhatsAppPayload();
    return value;
};
const text = (value: unknown, maximum: number): string => {
    if (typeof value !== 'string' || value.length > maximum) throw new InvalidWhatsAppPayload();
    return value;
};

/** Exact command grammar: prose containing “да”/“ок” must not mutate a booking. */
export function parseInboxCommand(value: string): { command: InboxCommand; booking_number: number | null } {
    const normalized = value.trim().toLowerCase();
    const cancel = /^(?:отмена|отменить(?:\s+(?:бронь|запись))?|cancel|жокко чыгар(?:уу|ам)?)(?:\s+(\d{1,6}))?$/.exec(normalized);
    const confirm = /^(?:подтвердить|подтверди|подтверждаю|confirm|да|ок|ok|ырастоо|ырастайм|ооба)(?:\s+(\d{1,6}))?$/.exec(normalized);
    const match = cancel || confirm;
    if (match) return { command: cancel ? 'cancel' : 'confirm', booking_number: match[1] === undefined ? null : Number(match[1]) };
    if (/^(?:напомни(?: мне)?|remind|мои записи|мои брони|my bookings|(?:менин )?жазылууларым)$/.test(normalized)) return { command: 'remind', booking_number: null };
    if (/^(?:помощь|help|команды|commands|что можно|жардам|\?)$/.test(normalized)) return { command: 'help', booking_number: null };
    return { command: 'booking_info', booking_number: null };
}

/** The hash includes all command inputs, including the original signed timestamp. */
export function parseWhatsAppInboxBody(body: unknown, receiver: string): IncomingInboxMessage[] {
    if (!/^\d{1,32}$/.test(receiver)) throw new InvalidWhatsAppPayload();
    const root = object(body);
    if (root.object !== 'whatsapp_business_account') throw new InvalidWhatsAppPayload();
    const messages: IncomingInboxMessage[] = [];
    for (const entry of list(root.entry, 100)) {
        for (const change of list(object(entry).changes, 100)) {
            const value = object(object(change).value);
            const metadata = object(value.metadata);
            if (metadata.phone_number_id !== receiver) throw new InvalidWhatsAppPayload();
            // Delivery status callbacks do not authorize commands or prove an uncertain send failed;
            // failed statuses are read separately by parseWhatsAppDeliveryFailures.
            if (value.statuses !== undefined) list(value.statuses, 100);
            for (const raw of value.messages === undefined ? [] : list(value.messages, 100)) {
                const message = object(raw);
                const id = text(message.id, 512);
                const from = text(message.from, 16);
                const timestamp = text(message.timestamp, 12);
                const messageType = text(message.type, 32);
                if (!id || !/^\d{7,15}$/.test(from) || !/^\d{1,12}$/.test(timestamp) || !/^[a-z_]+$/.test(messageType)) throw new InvalidWhatsAppPayload();
                const seconds = Number(timestamp);
                if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 253402300799) throw new InvalidWhatsAppPayload();
                const bodyText = messageType === 'text' ? text(object(message.text).body, 4096) : '';
                const command = messageType === 'text' ? parseInboxCommand(bodyText) : { command: 'media' as const, booking_number: null };
                const normalized = { receiver, message_id: id, sender: `+${from}`, provider_timestamp: new Date(seconds * 1000).toISOString(), message_type: messageType, text: bodyText, ...command };
                messages.push({ ...normalized, payload_hash: createHash('sha256').update(JSON.stringify(normalized)).digest('hex') });
                if (messages.length > 100) throw new InvalidWhatsAppPayload();
            }
        }
    }
    return messages;
}

/** Every «доставлено», «прочитано» and «не доставлено» of the callback; run after parseWhatsAppInboxBody, as below. */
export function parseWhatsAppDeliveryStatuses(body: unknown, receiver: string): WhatsAppCodeStatus[] {
    const failed = parseWhatsAppDeliveryFailures(body, receiver).map((failure) => ({ ...failure, status: 'failed' as const }));
    const delivered: WhatsAppCodeStatus[] = [];
    for (const entry of list(object(body).entry, 100)) {
        for (const change of list(object(entry).changes, 100)) {
            const value = object(object(change).value);
            for (const raw of value.statuses === undefined ? [] : list(value.statuses, 100)) {
                if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
                const { id, status } = raw as Record<string, unknown>;
                if ((status !== 'delivered' && status !== 'read') || typeof id !== 'string' || !id || id.length > 512) continue;
                if (delivered.length < 100) delivered.push({ provider_id: id, status: 'delivered', error_code: null });
            }
        }
    }
    return [...failed, ...delivered];
}

export type WhatsAppDeliveryFailure = { provider_id: string; error_code: string };

/**
 * Failed delivery statuses of messages the API had accepted (R25-07): 131047 (outside the 24-hour
 * window), 131026 (undeliverable), template errors. Only reported, never acted on beyond marking the
 * booking outbox receipt. Run after parseWhatsAppInboxBody validated the envelope and receiver; an
 * odd status entry is skipped rather than rejecting the whole webhook.
 */
export function parseWhatsAppDeliveryFailures(body: unknown, receiver: string): WhatsAppDeliveryFailure[] {
    const failures: WhatsAppDeliveryFailure[] = [];
    for (const entry of list(object(body).entry, 100)) {
        for (const change of list(object(entry).changes, 100)) {
            const value = object(object(change).value);
            if (object(value.metadata).phone_number_id !== receiver) throw new InvalidWhatsAppPayload();
            for (const raw of value.statuses === undefined ? [] : list(value.statuses, 100)) {
                if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
                const status = raw as Record<string, unknown>;
                if (status.status !== 'failed' || typeof status.id !== 'string' || !status.id || status.id.length > 512) continue;
                const first = Array.isArray(status.errors) ? status.errors[0] as Record<string, unknown> | undefined : undefined;
                const code = first && typeof first === 'object' ? first.code : undefined;
                failures.push({ provider_id: status.id, error_code: typeof code === 'number' && Number.isSafeInteger(code) ? `whatsapp_${code}` : 'whatsapp_failed' });
                if (failures.length > 100) throw new InvalidWhatsAppPayload();
            }
        }
    }
    return failures;
}
