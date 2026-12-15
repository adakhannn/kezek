import { serverTelegramAssistantEn } from '@/app/_components/i18n/dictionaries/serverTelegramAssistant.en';
import { serverTelegramAssistantKy } from '@/app/_components/i18n/dictionaries/serverTelegramAssistant.ky';
import { serverTelegramAssistantRu } from '@/app/_components/i18n/dictionaries/serverTelegramAssistant.ru';
import type { ChatTextKey } from '@/lib/bookingChat/channel';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';
import { whatsAppAssistantText } from '@/lib/whatsappAssistant/messages';

type OwnKey = keyof typeof serverTelegramAssistantRu extends `server.telegramAssistant.${infer Name}` ? Name : never;
export type TelegramTextKey = ChatTextKey | OwnKey;

const DICTIONARIES: Record<ReportsLocale, Record<keyof typeof serverTelegramAssistantRu, string>> = {
    ru: serverTelegramAssistantRu, ky: serverTelegramAssistantKy, en: serverTelegramAssistantEn,
};

/** Telegram's own text, or the one of the WhatsApp assistant when it names no messenger (one wording for both). */
export function telegramAssistantText(locale: ReportsLocale, key: TelegramTextKey, values: Record<string, string | number> = {}): string {
    const own = (DICTIONARIES[locale] as Record<string, string>)[`server.telegramAssistant.${key}`];
    if (own === undefined) return whatsAppAssistantText(locale, `server.whatsAppAssistant.${key as ChatTextKey}`, values);
    return own.replace(/\{([a-zA-Z]+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}
