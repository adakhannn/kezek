import { whatsAppPhoneHash } from './config';
import { isBookingAskText, isStartText, salonCodeOf } from './text';

import { parseInboxCommand } from '@/lib/whatsappInbox/parse';


/**
 * Inbound messages of a webhook body as «Запись через WhatsApp» sees them. Runs after parseWhatsAppInboxBody accepted the
 * envelope (object, receiver, ids, senders, timestamps), so it reads the same fields without throwing; anything odd is
 * skipped and stays with the existing inbox.
 *
 * route (whatsapp_assistant_receive decides with it; the assistant never starts a conversation on its own):
 *   code:         a text with a salon code «#k-xxxxxx» (the wa.me link of a salon page): may start a conversation;
 *   conversation: other free text: taken only from a live assistant conversation;
 *   ask:          free text that asks for a booking: taken from a number without a conversation too (never after STOP), it
 *                 gets the list of businesses;
 *   start:        START: taken only from a number that sent STOP (or a live conversation);
 *   button:       a reply button or a list row of ours (wa1:…);
 *   reply:        a bare confirm/cancel word of the inbox grammar with no booking number («да», «ок», «отмена»,
 *                 «cancel»): taken only from a live assistant conversation, where it answers the assistant (the inbox
 *                 would confirm or cancel a real booking with it); from any other number it stays with the inbox;
 *   command:      every other inbox command («подтвердить 1», «отмена 2», «напомни», «мои записи», «помощь»): never
 *                 taken, sent only so the database states it explicitly.
 * Media, locations and other people's buttons are not sent at all: they stay with the inbox.
 */
export type AssistantInbound = {
    message_id: string;
    phone_hash: string;
    sender: string;
    kind: 'text' | 'button';
    text: string | null;
    button_id: string | null;
    code: string | null;
    profile_name: string | null;
    provider_timestamp: string;
    route: 'code' | 'conversation' | 'ask' | 'start' | 'button' | 'reply' | 'command';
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
                    const code = salonCodeOf(text);
                    const inbox = parseInboxCommand(text);
                    const route = (inbox.command === 'confirm' || inbox.command === 'cancel') && inbox.booking_number === null ? 'reply'
                        : inbox.command !== 'booking_info' ? 'command'
                            : code ? 'code' : isStartText(text) ? 'start' : isBookingAskText(text) ? 'ask' : 'conversation';
                    out.push({ ...base, kind: 'text', text, button_id: null, code: route === 'code' ? code : null, route });
                    continue;
                }
                if (type === 'interactive') {
                    const interactive = obj(message.interactive);
                    const reply = obj(interactive?.button_reply) ?? obj(interactive?.list_reply);
                    const buttonId = str(reply?.id);
                    if (buttonId && BUTTON_ID.test(buttonId)) {
                        out.push({ ...base, kind: 'button', text: null, button_id: buttonId, code: null, route: 'button' });
                    }
                }
            }
        }
    }
    return out.slice(0, 100);
}
