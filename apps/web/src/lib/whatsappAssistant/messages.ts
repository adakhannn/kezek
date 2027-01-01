import { fillText } from '@shared-client/fillText';

import { serverWhatsAppAssistantEn } from '@/app/_components/i18n/dictionaries/serverWhatsAppAssistant.en';
import { serverWhatsAppAssistantKy } from '@/app/_components/i18n/dictionaries/serverWhatsAppAssistant.ky';
import { serverWhatsAppAssistantRu } from '@/app/_components/i18n/dictionaries/serverWhatsAppAssistant.ru';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/** The texts «Запись через WhatsApp» sends, by the language of the client's message; {name} placeholders filled. */
export type WhatsAppAssistantKey = keyof typeof serverWhatsAppAssistantRu;

const DICTIONARIES: Record<ReportsLocale, Record<WhatsAppAssistantKey, string>> = {
    ru: serverWhatsAppAssistantRu, ky: serverWhatsAppAssistantKy, en: serverWhatsAppAssistantEn,
};

export function whatsAppAssistantText(locale: ReportsLocale, key: WhatsAppAssistantKey, values: Record<string, string | number> = {}): string {
    const text = DICTIONARIES[locale][key];
    // The first message of the link keeps both pairs: everything between the quotes is a name for detectLocale.
    if (key === 'server.whatsAppAssistant.prefill') return text.replace(/\{([a-zA-Z]+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
    return fillText(text, values);
}
