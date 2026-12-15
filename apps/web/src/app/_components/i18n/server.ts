// Server-only i18n functions
// This file should NOT have 'use client' directive

import { ky as kyModules, ru as ruModules, en as enModules, type I18nKey } from './dictionaries';

type Locale = 'ky' | 'ru' | 'en';

type Translations = Record<string, string>;
type Dictionaries = Record<Locale, Translations>;

const defaultLocale: Locale = 'ru';

const dictionaries: Dictionaries = {
    ky: kyModules,
    ru: ruModules,
    en: enModules,
};

/**
 * A first visit has no cookie yet: the browser's first language, by the same rule as the client
 * (navigator.language in LanguageProvider), so the page is not sent in Russian and then half-switched.
 */
async function browserLocale(): Promise<Locale | null> {
    try {
        const { headers } = await import('next/headers');
        const first = (await headers()).get('accept-language')?.trim().slice(0, 2).toLowerCase();
        return first === 'ru' || first === 'ky' || first === 'en' ? first : null;
    } catch {
        // Outside a request scope.
        return null;
    }
}

/**
 * Серверная функция для получения локали: cookie, затем язык браузера, затем русский
 * Используется в server components для определения текущей локали
 */
export async function getServerLocale(): Promise<Locale> {
    try {
        const { getLocaleFromCookieServer } = await import('@/lib/cookies');
        const cookieLocale = await getLocaleFromCookieServer();
        if (cookieLocale) {
            return cookieLocale;
        }
    } catch {
        // ignore
    }
    return (await browserLocale()) ?? defaultLocale;
}

/**
 * Серверная функция для получения переводов в server components
 * 
 * @param locale - Если передана локаль, функция работает синхронно и использует её
 *                 Если не передана, функция работает асинхронно и берёт локаль из getServerLocale()
 */
export function getT(locale: Locale): <K extends I18nKey>(key: K, fallback?: string) => string;
export function getT(): Promise<<K extends I18nKey>(key: K, fallback?: string) => string>;
export function getT(locale?: Locale): (<K extends I18nKey>(key: K, fallback?: string) => string) | Promise<<K extends I18nKey>(key: K, fallback?: string) => string> {
    // Если локаль передана, работаем синхронно
    if (locale !== undefined) {
        const t = <K extends I18nKey>(key: K, fallback?: string): string => {
            const dict = dictionaries[locale] || {};
            if (Object.prototype.hasOwnProperty.call(dict, key)) {
                return dict[key];
            }
            const ruDict = dictionaries.ru || {};
            if (Object.prototype.hasOwnProperty.call(ruDict, key)) {
                return ruDict[key];
            }
            return fallback ?? key;
        };
        return t as <K extends I18nKey>(key: K, fallback?: string) => string;
    }
    
    // Если локаль не передана, работаем асинхронно: cookie, язык браузера, русский
    return (async () => {
        const actualLocale = await getServerLocale();

        return <K extends I18nKey>(key: K, fallback?: string): string => {
            const dict = dictionaries[actualLocale] || {};
            if (Object.prototype.hasOwnProperty.call(dict, key)) {
                return dict[key];
            }
            const ruDict = dictionaries.ru || {};
            if (Object.prototype.hasOwnProperty.call(ruDict, key)) {
                return ruDict[key];
            }
            return fallback ?? key;
        };
    })();
}

// Re-export I18nKey for convenience
export type { I18nKey };

