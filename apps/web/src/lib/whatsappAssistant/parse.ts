import { whatsAppPhoneHash } from './config';

import { parseInboxCommand } from '@/lib/whatsappInbox/parse';


/**
 * Inbound messages of a webhook body as «Запись через WhatsApp» sees them. Runs after parseWhatsAppInboxBody accepted the
 * envelope (object, receiver, ids, senders, timestamps), so it reads the same fields without throwing; anything odd is
 * skipped and stays with the existing inbox.
 *
 * route (whatsapp_assistant_receive decides with it):
 *   assistant: free text (not an exact inbox command), a salon code, STOP/START, a reply button of ours (wa1:…);
 *   command:   an exact command of the existing inbox («да», «отмена 2», «помощь»): the assistant takes it only while
 *              the number is in an assistant conversation;
 *   other:     media, location, someone else's buttons: likewise.
 */
export type AssistantInbound = {
    message_id: string;
    phone_hash: string;
    sender: string;
    kind: 'text' | 'button' | 'other';
    text: string | null;
    button_id: string | null;
    profile_name: string | null;
    provider_timestamp: string;
    route: 'assistant' | 'command' | 'other';
};

const BUTTON_ID = /^wa1:[a-z]:[0-9a-z-]{1,40}$/;

const obj = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function profileNames(value: Record<string, unknown>): Map<string, string> {
    const names = new Map<string, string>();
    for (const raw of arr(value.contacts)) {
        const contact = obj(raw);
        const waId = str(contact?.wa_id);
        const name = str(obj(contact?.profile)?.name);
        if (waId && name) names.set(waId, name.slice(0, 120));
    }
    return names;
}

export function parseAssistantInbound(body: unknown, receiver: string): AssistantInbound[] {
    const out: AssistantInbound[] = [];
    for (const entry of arr(obj(body)?.entry)) {
        for (const change of arr(obj(entry)?.changes)) {
            const value = obj(obj(change)?.value);
            if (!value || obj(value.metadata)?.phone_number_id !== receiver) continue;
            const names = profileNames(value);
            for (const raw of arr(value.messages)) {
                const message = obj(raw);
                const id = str(message?.id);
                const from = str(message?.from);
                const timestamp = str(message?.timestamp);
                const type = str(message?.type);
                if (!message || !id || id.length > 512 || !from || !/^\d{7,15}$/.test(from) || !timestamp || !/^\d{1,12}$/.test(timestamp) || !type) continue;
                const sender = `+${from}`;
                const phoneHash = whatsAppPhoneHash(sender);
                if (!phoneHash) continue;
                const base = {
                    message_id: id,
                    phone_hash: phoneHash,
                    sender,
                    profile_name: names.get(from) ?? null,
                    provider_timestamp: new Date(Number(timestamp) * 1000).toISOString(),
                };
                if (type === 'text') {
                    const text = str(obj(message.text)?.body);
                    if (text === null || text.length > 4096) continue;
                    const command = parseInboxCommand(text).command;
                    out.push({ ...base, kind: 'text', text, button_id: null, route: command === 'booking_info' ? 'assistant' : 'command' });
                    continue;
                }
                if (type === 'interactive') {
                    const reply = obj(obj(message.interactive)?.button_reply);
                    const buttonId = str(reply?.id);
                    if (buttonId && BUTTON_ID.test(buttonId)) {
                        out.push({ ...base, kind: 'button', text: null, button_id: buttonId, route: 'assistant' });
                        continue;
                    }
                }
                out.push({ ...base, kind: 'other', text: null, button_id: null, route: 'other' });
            }
        }
    }
    return out.slice(0, 100);
}
