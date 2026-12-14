import { serverClientAssistantEn } from '@/app/_components/i18n/dictionaries/serverClientAssistant.en';
import { serverClientAssistantKy } from '@/app/_components/i18n/dictionaries/serverClientAssistant.ky';
import { serverClientAssistantRu } from '@/app/_components/i18n/dictionaries/serverClientAssistant.ru';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

/** The texts the client chat stream writes itself (SSE is not localized by withErrorHandler), by the request locale. */
type Key = keyof typeof serverClientAssistantRu;

const DICTIONARIES: Record<ReportsLocale, Record<Key, string>> = {
    ru: serverClientAssistantRu, ky: serverClientAssistantKy, en: serverClientAssistantEn,
};

export function clientAssistantText(locale: ReportsLocale, key: Key): string {
    return DICTIONARIES[locale][key];
}

export { serverClientAssistantRu };
