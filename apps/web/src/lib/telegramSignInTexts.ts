import { serverTelegramSignInEn } from '@/app/_components/i18n/dictionaries/serverTelegramSignIn.en';
import { serverTelegramSignInKy } from '@/app/_components/i18n/dictionaries/serverTelegramSignIn.ky';
import { serverTelegramSignInRu } from '@/app/_components/i18n/dictionaries/serverTelegramSignIn.ru';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

type Key = keyof typeof serverTelegramSignInRu extends `server.telegramSignIn.${infer Name}` ? Name : never;
const DICTIONARIES: Record<ReportsLocale, Record<keyof typeof serverTelegramSignInRu, string>> = {
    ru: serverTelegramSignInRu, ky: serverTelegramSignInKy, en: serverTelegramSignInEn,
};

/** The language of the person's Telegram (`from.language_code`, for example "ky" or "en-US"); Russian for the rest. */
export function telegramLocale(from: { language_code?: string } | null | undefined): ReportsLocale {
    const code = from?.language_code?.slice(0, 2).toLowerCase();
    return code === 'ky' || code === 'en' ? code : 'ru';
}

export function telegramSignInText(locale: ReportsLocale, key: Key, values: Record<string, string> = {}): string {
    return DICTIONARIES[locale][`server.telegramSignIn.${key}`].replace(/\{([a-z]+)\}/g, (match, name: string) => values[name] ?? match);
}
