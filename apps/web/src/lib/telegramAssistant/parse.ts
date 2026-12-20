import { telegramBotId, telegramSenderHash } from './config';
import { voiceMark } from './voice';

import type { ChatCommand } from '@/lib/bookingChat/channel';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/**
 * Which updates of the shared bot are the booking assistant's. The sign-in and linking links and buttons (kl1_, kw1_, km1_,
 * kl1:, kw1:, km1c:) are never matched here, whatever the switches say: their handlers own them.
 * Only a private chat of a person with the bot: groups, channels, edits and other bots are not read.
 */

export type TelegramAssistantUpdate = {
    message_id: string;
    provider_seq: number;
    phone_hash: string;
    sender: string;
    kind: 'text' | 'button' | 'contact' | 'other';
    text: string | null;
    button_id: string | null;
    profile_name: string | null;
    provider_timestamp: string;
    route: 'code' | 'command' | 'conversation' | 'button' | 'contact' | 'media';
};

/** An update of ours: a kb1 link or button is ours even when the feature is off, the rest only when it is on. */
export type ParsedUpdate = {
    telegramId: number;
    explicit: boolean;
    /** The language to answer in before anything is known about the sender. */
    locale: ReportsLocale;
    callbackId: string | null;
    message: TelegramAssistantUpdate | null;
};

const LOCALES: readonly ReportsLocale[] = ['ru', 'ky', 'en'];
const localeOf = (value: unknown): ReportsLocale | null => {
    const code = typeof value === 'string' ? value.slice(0, 2).toLowerCase() : '';
    return LOCALES.find((locale) => locale === code) ?? null;
};
const object = (value: unknown): Record<string, unknown> | null =>
    (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** kb1_<business code>_<language> of https://t.me/<bot>?start=…: the code of the WhatsApp link, nothing secret. */
const LINK = /^\/start(?:@\w+)?\s+kb1_([a-z2-9]{6})_(ru|ky|en)$/i;
const BROKEN_LINK = /^\/start(?:@\w+)?\s+kb1(?:_|$)/i;
const COMMAND = /^\/([a-z0-9_]{1,32})(?:@\w+)?$/i;
const BUTTON = /^kb1:[a-z]:[0-9a-z-]{1,40}$/;
const MEDIA = ['photo', 'voice', 'audio', 'video', 'video_note', 'document', 'sticker', 'animation', 'location', 'venue', 'story', 'poll', 'dice'];

/**
 * Commands are stored in one form, «/start kb1_<code>_<locale>» or «/<name> <locale>», and read back by commandOf; the
 * language of a bare command is the Telegram app's. An unknown command is answered with the help.
 */
export function commandOf(stored: string): ChatCommand | null {
    const link = LINK.exec(stored);
    if (link) return { kind: 'code', code: link[1].toLowerCase(), locale: localeOf(link[2]) };
    const match = /^\/(start|book|stop|help)(?: (ru|ky|en))?$/.exec(stored);
    if (!match) return null;
    return { kind: match[1] === 'book' ? 'list' : match[1] as 'start' | 'stop' | 'help', locale: localeOf(match[2]) };
}

/** The number of the sender's own contact, sent with the button: not a forwarded card, not somebody else's. */
function ownNumber(message: Record<string, unknown>, telegramId: number): string | null {
    const contact = object(message.contact);
    if (!contact || contact.user_id !== telegramId) return null;
    if (message.forward_origin || message.forward_date || message.forward_from) return null;
    const digits = text(contact.phone_number).replace(/\D/g, '');
    return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
}

/** Null = not an update of the booking assistant: the webhook goes on as it would without it. */
export function parseTelegramAssistantUpdate(update: unknown, now: () => number = Date.now): ParsedUpdate | null {
    const root = object(update);
    const callback = object(root?.callback_query);
    const message = callback ? object(callback.message) : object(root?.message);
    const from = object(callback ? callback.from : message?.from);
    const chat = object(message?.chat);
    if (!root || !message || !from || !chat) return null;
    const telegramId = from.id;
    if (typeof telegramId !== 'number' || !Number.isSafeInteger(telegramId) || telegramId <= 0 || from.is_bot === true
        || chat.type !== 'private' || chat.id !== telegramId) return null;
    const language = localeOf(from.language_code) ?? 'ru';
    // Control characters are ours alone (the mark of a voice message).
    const body = text(message.text).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim();
    const voice = voiceMark(message.voice);

    let part: Pick<TelegramAssistantUpdate, 'kind' | 'text' | 'button_id' | 'route'>;
    let locale = language;
    let explicit = false;
    if (callback) {
        const data = text(callback.data);
        if (!data.startsWith('kb1:')) return null;
        explicit = true;
        part = { kind: 'button', text: null, button_id: BUTTON.test(data) ? data : 'kb1:z:unknown', route: 'button' };
    } else if (message.contact) {
        part = { kind: 'contact', text: ownNumber(message, telegramId), button_id: null, route: 'contact' };
    } else if (body) {
        const link = LINK.exec(body);
        const name = COMMAND.exec(body)?.[1].toLowerCase();
        if (link) {
            explicit = true;
            locale = localeOf(link[2]) ?? language;
            part = { kind: 'text', text: `/start kb1_${link[1].toLowerCase()}_${locale}`, button_id: null, route: 'code' };
        } else if (BROKEN_LINK.test(body)) {
            explicit = true;
            part = { kind: 'text', text: `/start ${language}`, button_id: null, route: 'command' };
        } else if (name) {
            const known = ['start', 'book', 'stop'].includes(name) ? name : 'help';
            part = { kind: 'text', text: `/${known} ${language}`, button_id: null, route: 'command' };
        } else if (/^\/start(?:@\w+)?\s/i.test(body)) {
            // Another payload (km1_, or something unknown): the sign-in handler answers it.
            return null;
        } else {
            part = { kind: 'text', text: body.slice(0, 4096), button_id: null, route: 'conversation' };
        }
    } else if (voice) {
        part = { kind: 'text', text: voice, button_id: null, route: 'conversation' };
    } else if (MEDIA.some((key) => message[key] !== undefined)) {
        part = { kind: 'other', text: null, button_id: null, route: 'media' };
    } else {
        return null;
    }

    const botId = telegramBotId();
    const hash = telegramSenderHash(telegramId);
    const updateId = root.update_id;
    const numbered = typeof updateId === 'number' && Number.isSafeInteger(updateId) && updateId >= 0;
    // A press carries no time of its own (message.date is the time of our message): the time it arrived.
    const seconds = !callback && typeof message.date === 'number' && message.date > 0 ? message.date : null;
    const at = seconds === null ? now() : Math.min(seconds * 1000, now());
    const profileName = [text(from.first_name), text(from.last_name)].join(' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    return {
        telegramId, explicit, locale, callbackId: callback ? text(callback.id) || null : null,
        message: botId && hash && numbered ? {
            message_id: `tg:${botId}:${updateId}`, provider_seq: updateId as number, phone_hash: hash, sender: `tg:${telegramId}`,
            profile_name: profileName || null, provider_timestamp: new Date(at).toISOString(), ...part,
        } : null,
    };
}
