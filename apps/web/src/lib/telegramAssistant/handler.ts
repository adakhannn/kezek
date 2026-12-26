import { TELEGRAM_ASSISTANT_LIMITS, telegramIdOf } from './config';
import { telegramAssistantText } from './messages';
import { commandOf } from './parse';
import { heardLine, readVoice } from './voice';

import type { ChatChannel, ChatReply } from '@/lib/bookingChat/channel';
import { handleChatMessage, type ChatDeps } from '@/lib/bookingChat/handler';
import type { ChatPayload, InboundLease, SalonChoice } from '@/lib/bookingChat/store';
import { clip, detectLocale, guestNameOf } from '@/lib/bookingChat/text';
import type { HandleResult } from '@/lib/bookingChat/worker';
import { BOOKING_BUTTON_PREFIX } from '@/lib/bookingReply/buttons';

/**
 * Telegram's side of the booking chat (docs/assistant/TELEGRAM_ASSISTANT.md): the conversation is src/lib/bookingChat, this
 * file turns its answers into sendMessage bodies. Everything is plain text (no parse_mode), so neither the model nor a name
 * can add a link or a button: buttons come only from here.
 */

export const TELEGRAM_CHANNEL_NOTE = [
    'Channel: Telegram. The client writes to the Kelchi Telegram bot, not on the page of the business, and does not need to sign in.',
    'After propose_booking the client gets a separate message with the booking and two buttons, «Book» and «Cancel» (in the answer',
    'language); tell them to check it and press «Book». If a phone number is needed, the bot asks for it after that press: never ask',
    'for a phone number or a name yourself, and never say that a typed number will do.',
    'After find_free_slots for one service the bot puts the same times under your answer as buttons: name at most three of them',
    'and say that a time can be chosen with a button. /start opens booking by buttons without you.',
    'After my_bookings the bot puts buttons that cancel or move each booking under your answer: tell the client to press one, do',
    'not give the link. You cannot cancel or move anything yourself and never say that it is done.',
    'Keep answers short (under 600 characters), plain text without any markdown, no tables.',
    'If the client wants to book somewhere else, tell them to send /book.',
    `If they ask for a person of the business, tell them to write one of these, in their language: ${(['ru', 'ky', 'en'] as const)
        .map((locale) => `«${telegramAssistantText(locale, 'staff.words')}»`).join(', ')}.`,
].join(' ');

const chatId = (sender: string) => telegramIdOf(sender);

function message(sender: string, body: string, replyMarkup: Record<string, unknown>): ChatPayload {
    return {
        chat_id: chatId(sender), text: clip(body, TELEGRAM_ASSISTANT_LIMITS.maxTextChars),
        link_preview_options: { is_disabled: true }, reply_markup: replyMarkup,
    };
}

const line = (value: string | null) => (value ?? '').replace(/\s+/g, ' ').trim();
const button = (title: string, data: string) => ({ text: clip(title, TELEGRAM_ASSISTANT_LIMITS.maxButtonTitleChars), callback_data: data });
type Button = { text: string; callback_data: string };
const keyboard = (rows: Button[][]) => ({ inline_keyboard: rows });
const inline = (rows: Button[]) => keyboard(rows.map((item) => [item]));

/** A button is too short to tell two equal names apart: the message lists them with addresses, the buttons carry the numbers. */
function choicesPayload(sender: string, reply: Extract<ChatReply, { type: 'choices' }>): ChatPayload {
    const tr = (key: 'choose.last' | 'choose.past' | 'choose.others') => telegramAssistantText(reply.locale, key);
    const recent = reply.salons.filter((salon) => salon.biz_id === reply.last);
    const rest = reply.salons.filter((salon) => salon.biz_id !== reply.last);
    const salons = [...recent, ...rest.filter((salon) => salon.past), ...rest.filter((salon) => !salon.past)].slice(0, 10);
    const row = (salon: SalonChoice) => {
        const address = clip(line(salon.address), 120);
        return `${salons.indexOf(salon) + 1}. ${clip(line(salon.name), 120)}${address ? ` • ${address}` : ''}`;
    };
    const groups = [
        { title: tr('choose.last'), salons: recent },
        { title: tr('choose.past'), salons: salons.filter((salon) => rest.includes(salon) && salon.past) },
        { title: tr('choose.others'), salons: salons.filter((salon) => rest.includes(salon) && !salon.past) },
    ].filter((group) => group.salons.length > 0);
    // Nothing but «others» needs no headings.
    const list = groups.length === 1 && groups[0].salons.every((salon) => !salon.past)
        ? groups[0].salons.map(row)
        : groups.flatMap((group, index) => [...(index > 0 ? [''] : []), group.title, ...group.salons.map(row)]);
    return message(sender, `${reply.body}\n\n${list.join('\n')}`,
        inline(salons.map((salon, index) => button(`${index + 1}. ${line(salon.name)}`, `kb1:s:${salon.biz_id}`))));
}

export function renderTelegramReply(sender: string, reply: ChatReply): ChatPayload {
    switch (reply.type) {
        // Any plain answer takes the «Поделиться номером» keyboard away; without one the field does nothing.
        case 'text': return message(sender, reply.body, { remove_keyboard: true });
        case 'draft': return message(sender, reply.body, inline([
            button(telegramAssistantText(reply.locale, 'button.book'), `kb1:c:${reply.draftId}`),
            button(telegramAssistantText(reply.locale, 'button.cancel'), `kb1:x:${reply.draftId}`),
            ...(reply.forOther ? [] : [button(telegramAssistantText(reply.locale, 'button.forOther'), `kb1:o:${reply.draftId}`)]),
        ]));
        case 'choices': return choicesPayload(sender, reply);
        case 'buttons': return message(sender, reply.body, keyboard(reply.rows.map((row) => row.map((item) => button(line(item.title) || '•', item.data.startsWith(BOOKING_BUTTON_PREFIX) ? item.data : `kb1:${item.data}`)))));
        case 'resume': return message(sender, reply.body, inline([
            button(telegramAssistantText(reply.locale, 'button.resume', { salon: line(reply.salon.name) }), `kb1:s:${reply.salon.biz_id}`),
            button(telegramAssistantText(reply.locale, 'button.other'), 'kb1:l:list'),
        ]));
        case 'ask_contact': return message(sender, reply.body, {
            keyboard: [[{ text: telegramAssistantText(reply.locale, 'button.shareContact'), request_contact: true }]],
            resize_keyboard: true, one_time_keyboard: true,
        });
    }
}

/** The model writes the chat's markdown subset; without parse_mode its marks would be shown as they are. */
export function toTelegramText(markdown: string): string {
    return clip(markdown.replace(/\r\n/g, '\n').replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/\n{3,}/g, '\n\n').trim(),
        TELEGRAM_ASSISTANT_LIMITS.maxTextChars);
}

export const telegramChannel: ChatChannel = {
    id: 'telegram',
    logScope: 'TelegramAssistant',
    // Nothing: even a part of a Telegram id would point at a person.
    logSender: () => ({}),
    text: telegramAssistantText,
    note: TELEGRAM_CHANNEL_NOTE,
    buttonPattern: /^kb1:([a-z]):([0-9a-z-]{1,40})$/,
    answerText: toTelegramText,
    guest: (_sender, profileName) => ({ phone: null, name: guestNameOf(profileName) ?? 'Telegram' }),
    guestBookings: () => null,
    direct: { text: telegramAssistantText, command: commandOf },
};

export async function handleTelegramInbound(deps: ChatDeps, lease: InboundLease): Promise<HandleResult> {
    const sender = lease.sender ?? '';
    if (chatId(sender) === null) return { replies: [], status: 'ignored', outcome: 'no_sender' };
    const voice = await readVoice(lease);
    if (voice && 'problem' in voice) {
        const locale = (await deps.store.contact(lease.phone_hash))?.locale ?? 'ru';
        return { replies: [renderTelegramReply(sender, { type: 'text', body: telegramAssistantText(locale, voice.problem) })], status: 'done', outcome: voice.problem.replace('.', '_').toLowerCase() };
    }
    const result = await handleChatMessage(deps, telegramChannel, voice ? { ...lease, message_text: voice.text } : lease);
    if (voice && result.replies.length > 0) {
        const locale = detectLocale(voice.text, (await deps.store.contact(lease.phone_hash))?.locale ?? 'ru') ?? 'ru';
        result.replies[0] = { ...result.replies[0], body: `${heardLine(locale, voice.text)}\n\n${result.replies[0].body}` };
    }
    return { ...result, replies: result.replies.map((reply) => renderTelegramReply(sender, reply)) };
}
