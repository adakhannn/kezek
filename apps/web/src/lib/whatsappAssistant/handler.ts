import { WHATSAPP_ASSISTANT_LIMITS, maskWhatsAppPhone } from './config';
import { whatsAppAssistantText, type WhatsAppAssistantKey } from './messages';
import type { InboundLease, SalonChoice, WhatsAppPayload } from './store';
import { clip, guestNameOf, toWhatsAppText } from './text';

import type { ChatChannel, ChatReply } from '@/lib/bookingChat/channel';
import { handleChatMessage, type ChatDeps } from '@/lib/bookingChat/handler';
import type { HandleResult as WorkerHandleResult } from '@/lib/bookingChat/worker';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/**
 * WhatsApp's side of the booking chat (docs/assistant/WHATSAPP_ASSISTANT.md): the conversation is src/lib/bookingChat, this
 * file turns its answers into Cloud API messages within Meta's limits and says who the sender is. A sender without a
 * Kelchi account books as a guest by the WhatsApp number, which Meta has proven.
 */

/** Per-message note after the cache breakpoint (English, like the tool hints; the answer language is set above it). */
export const WHATSAPP_CHANNEL_NOTE = [
    'Channel: WhatsApp. The client writes to the Kelchi WhatsApp number, not on the page of the business, and does not need to sign in:',
    'the booking goes to their WhatsApp number. After propose_booking the client gets a separate message with the booking',
    'and two buttons, «Book» and «Cancel» (in the answer language); tell them to check it and press «Book».',
    'Keep answers short (under 600 characters), plain text, no tables; **bold** only for times.',
    'If the client wants to book somewhere else, tell them to write «другое заведение» (in Russian), «башка жер» (in Kyrgyz) or «another business» (in English).',
].join(' ');

export type HandlerDeps = ChatDeps;
export type HandleResult = WorkerHandleResult<WhatsAppPayload>;

function textPayload(to: string, body: string): WhatsAppPayload {
    return {
        messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, ''), type: 'text',
        text: { preview_url: false, body: clip(body, WHATSAPP_ASSISTANT_LIMITS.maxTextChars) },
    };
}

function buttonsPayload(to: string, body: string, buttons: Array<{ id: string; title: string }>): WhatsAppPayload {
    return {
        messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, ''), type: 'interactive',
        interactive: {
            type: 'button',
            body: { text: clip(body, WHATSAPP_ASSISTANT_LIMITS.maxInteractiveBodyChars) },
            action: {
                buttons: buttons.slice(0, 3).map((button) => ({
                    type: 'reply', reply: { id: button.id, title: clip(button.title, WHATSAPP_ASSISTANT_LIMITS.maxButtonTitleChars) },
                })),
            },
        },
    };
}

/**
 * The «другой салон» list: the salons the client has booked at, then the others. Within Meta's limits (10 rows in all, titles
 * of 24 characters, descriptions of 72); a name longer than its title is repeated in the description, before the address, which always keeps its room.
 */
export function salonListPayload(to: string, body: string, salons: SalonChoice[], locale: ReportsLocale): WhatsAppPayload {
    const tr = (key: WhatsAppAssistantKey) => whatsAppAssistantText(locale, key);
    const { maxListRows, maxListTitleChars, maxListDescriptionChars, maxListAddressChars, maxInteractiveBodyChars, maxButtonTitleChars } = WHATSAPP_ASSISTANT_LIMITS;
    const line = (value: string | null) => (value ?? '').replace(/\s+/g, ' ').trim();
    const rows = salons.slice(0, maxListRows).map((salon) => {
        const name = line(salon.name);
        const long = name.length > maxListTitleChars;
        const address = clip(line(salon.address), long ? maxListAddressChars : maxListDescriptionChars);
        const room = maxListDescriptionChars - (address ? address.length + 3 : 0);
        const description = [long ? clip(name, room) : '', address].filter(Boolean).join(' • ');
        return { past: salon.past, row: { id: `wa1:s:${salon.biz_id}`, title: clip(name, maxListTitleChars), ...(description ? { description } : {}) } };
    });
    const sections = [
        { title: clip(tr('server.whatsAppAssistant.choose.past'), maxListTitleChars), rows: rows.filter((item) => item.past).map((item) => item.row) },
        { title: clip(tr('server.whatsAppAssistant.choose.others'), maxListTitleChars), rows: rows.filter((item) => !item.past).map((item) => item.row) },
    ].filter((section) => section.rows.length > 0);
    return {
        messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, ''), type: 'interactive',
        interactive: {
            type: 'list',
            body: { text: clip(body, maxInteractiveBodyChars) },
            action: { button: clip(tr('server.whatsAppAssistant.choose.button'), maxButtonTitleChars), sections },
        },
    };
}

function renderReply(to: string, reply: ChatReply): WhatsAppPayload {
    switch (reply.type) {
        case 'text': return textPayload(to, reply.body);
        case 'draft': return buttonsPayload(to, reply.body, [
            { id: `wa1:c:${reply.draftId}`, title: whatsAppAssistantText(reply.locale, 'server.whatsAppAssistant.button.book') },
            { id: `wa1:x:${reply.draftId}`, title: whatsAppAssistantText(reply.locale, 'server.whatsAppAssistant.button.cancel') },
        ]);
        case 'choices': return salonListPayload(to, reply.body, reply.salons, reply.locale);
        // Only a channel with `direct` asks these (src/lib/bookingChat/channel.ts).
        case 'ask_contact': case 'resume': case 'buttons': return textPayload(to, reply.body);
    }
}

export const whatsAppChannel: ChatChannel = {
    id: 'whatsapp',
    logScope: 'WhatsAppAssistant',
    logSender: (sender) => ({ phone: maskWhatsAppPhone(sender) }),
    text: (locale, key, values) => whatsAppAssistantText(locale, `server.whatsAppAssistant.${key}`, values),
    note: WHATSAPP_CHANNEL_NOTE,
    buttonPattern: /^wa1:([cxs]):([0-9a-z-]{1,40})$/,
    answerText: (markdown) => toWhatsAppText(markdown, WHATSAPP_ASSISTANT_LIMITS.maxTextChars),
    guest: (sender, profileName) => ({ phone: sender, name: guestNameOf(profileName) ?? `WhatsApp ${sender.slice(-4)}` }),
    guestBookings: (query, sender) => query.eq('client_phone', sender).is('client_id', null),
};

export async function handleInbound(deps: HandlerDeps, lease: InboundLease): Promise<HandleResult> {
    const result = await handleChatMessage(deps, whatsAppChannel, lease);
    return { ...result, replies: result.replies.map((reply) => renderReply(lease.sender ?? '', reply)) };
}
