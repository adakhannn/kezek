import { serverAssistantEn } from '@/app/_components/i18n/dictionaries/serverAssistant.en';
import { serverAssistantKy } from '@/app/_components/i18n/dictionaries/serverAssistant.ky';
import { serverAssistantRu } from '@/app/_components/i18n/dictionaries/serverAssistant.ru';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/** The texts the chat stream writes itself (SSE is not localized by withErrorHandler): picked by the request locale. */
type Key = keyof typeof serverAssistantRu;

const DICTIONARIES: Record<ReportsLocale, Record<Key, string>> = { ru: serverAssistantRu, ky: serverAssistantKy, en: serverAssistantEn };

export function assistantText(locale: ReportsLocale, key: Key): string {
    return DICTIONARIES[locale][key];
}

export { serverAssistantRu };
