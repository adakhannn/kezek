/**
 * API messages in the language of the request (FE-10).
 *
 * Services keep their Russian messages. The server dictionaries (server*.ru/ky/en.ts next to the UI
 * dictionaries, but outside the client bundle) map each exact Russian message, or a pattern of it with
 * {placeholders} where the service inserts a value, to Kyrgyz and English. localizeApiResponse rewrites
 * the `message` and `error` fields of a JSON API response, and the `message` of each validation issue
 * in `details.errors`, for the language of the request: the `kezek_lang` cookie, else the
 * `X-Kezek-Locale` header that the mobile app sends.
 * withErrorHandler and withRateLimit apply it, and withLocalizedMessages wraps the few route handlers
 * that use neither, so services need no changes. Russian, a missing cookie, an unknown message and
 * anything but a JSON object body leave the response as it is; so does any failure here.
 */
import { NextResponse } from 'next/server';

import { serverAdminEn } from '@/app/_components/i18n/dictionaries/serverAdmin.en';
import { serverAdminKy } from '@/app/_components/i18n/dictionaries/serverAdmin.ky';
import { serverAdminRu } from '@/app/_components/i18n/dictionaries/serverAdmin.ru';
import { serverAdministratorsEn } from '@/app/_components/i18n/dictionaries/serverAdministrators.en';
import { serverAdministratorsKy } from '@/app/_components/i18n/dictionaries/serverAdministrators.ky';
import { serverAdministratorsRu } from '@/app/_components/i18n/dictionaries/serverAdministrators.ru';
import { serverAssistantEn } from '@/app/_components/i18n/dictionaries/serverAssistant.en';
import { serverAssistantKy } from '@/app/_components/i18n/dictionaries/serverAssistant.ky';
import { serverAssistantRu } from '@/app/_components/i18n/dictionaries/serverAssistant.ru';
import { serverAuthEn } from '@/app/_components/i18n/dictionaries/serverAuth.en';
import { serverAuthKy } from '@/app/_components/i18n/dictionaries/serverAuth.ky';
import { serverAuthRu } from '@/app/_components/i18n/dictionaries/serverAuth.ru';
import { serverBillingEn } from '@/app/_components/i18n/dictionaries/serverBilling.en';
import { serverBillingKy } from '@/app/_components/i18n/dictionaries/serverBilling.ky';
import { serverBillingRu } from '@/app/_components/i18n/dictionaries/serverBilling.ru';
import { serverBookingEn } from '@/app/_components/i18n/dictionaries/serverBooking.en';
import { serverBookingKy } from '@/app/_components/i18n/dictionaries/serverBooking.ky';
import { serverBookingRu } from '@/app/_components/i18n/dictionaries/serverBooking.ru';
import { serverBusinessEn } from '@/app/_components/i18n/dictionaries/serverBusiness.en';
import { serverBusinessKy } from '@/app/_components/i18n/dictionaries/serverBusiness.ky';
import { serverBusinessRu } from '@/app/_components/i18n/dictionaries/serverBusiness.ru';
import { serverCertificatesEn } from '@/app/_components/i18n/dictionaries/serverCertificates.en';
import { serverCertificatesKy } from '@/app/_components/i18n/dictionaries/serverCertificates.ky';
import { serverCertificatesRu } from '@/app/_components/i18n/dictionaries/serverCertificates.ru';
import { serverClientAssistantEn } from '@/app/_components/i18n/dictionaries/serverClientAssistant.en';
import { serverClientAssistantKy } from '@/app/_components/i18n/dictionaries/serverClientAssistant.ky';
import { serverClientAssistantRu } from '@/app/_components/i18n/dictionaries/serverClientAssistant.ru';
import { serverClientsEn } from '@/app/_components/i18n/dictionaries/serverClients.en';
import { serverClientsKy } from '@/app/_components/i18n/dictionaries/serverClients.ky';
import { serverClientsRu } from '@/app/_components/i18n/dictionaries/serverClients.ru';
import { serverCommonEn } from '@/app/_components/i18n/dictionaries/serverCommon.en';
import { serverCommonKy } from '@/app/_components/i18n/dictionaries/serverCommon.ky';
import { serverCommonRu } from '@/app/_components/i18n/dictionaries/serverCommon.ru';
import { serverDayOffEn } from '@/app/_components/i18n/dictionaries/serverDayOff.en';
import { serverDayOffKy } from '@/app/_components/i18n/dictionaries/serverDayOff.ky';
import { serverDayOffRu } from '@/app/_components/i18n/dictionaries/serverDayOff.ru';
import { serverFavoritesEn } from '@/app/_components/i18n/dictionaries/serverFavorites.en';
import { serverFavoritesKy } from '@/app/_components/i18n/dictionaries/serverFavorites.ky';
import { serverFavoritesRu } from '@/app/_components/i18n/dictionaries/serverFavorites.ru';
import { serverQueueEn } from '@/app/_components/i18n/dictionaries/serverQueue.en';
import { serverQueueKy } from '@/app/_components/i18n/dictionaries/serverQueue.ky';
import { serverQueueRu } from '@/app/_components/i18n/dictionaries/serverQueue.ru';
import { serverReceptionEn } from '@/app/_components/i18n/dictionaries/serverReception.en';
import { serverReceptionKy } from '@/app/_components/i18n/dictionaries/serverReception.ky';
import { serverReceptionRu } from '@/app/_components/i18n/dictionaries/serverReception.ru';
import { serverReportsEn } from '@/app/_components/i18n/dictionaries/serverReports.en';
import { serverReportsKy } from '@/app/_components/i18n/dictionaries/serverReports.ky';
import { serverReportsRu } from '@/app/_components/i18n/dictionaries/serverReports.ru';
import { serverReturnRemindersEn } from '@/app/_components/i18n/dictionaries/serverReturnReminders.en';
import { serverReturnRemindersKy } from '@/app/_components/i18n/dictionaries/serverReturnReminders.ky';
import { serverReturnRemindersRu } from '@/app/_components/i18n/dictionaries/serverReturnReminders.ru';
import { serverSectionsEn } from '@/app/_components/i18n/dictionaries/serverSections.en';
import { serverSectionsKy } from '@/app/_components/i18n/dictionaries/serverSections.ky';
import { serverSectionsRu } from '@/app/_components/i18n/dictionaries/serverSections.ru';
import { serverStaffEn } from '@/app/_components/i18n/dictionaries/serverStaff.en';
import { serverStaffKy } from '@/app/_components/i18n/dictionaries/serverStaff.ky';
import { serverStaffRu } from '@/app/_components/i18n/dictionaries/serverStaff.ru';
import { serverSuppliesEn } from '@/app/_components/i18n/dictionaries/serverSupplies.en';
import { serverSuppliesKy } from '@/app/_components/i18n/dictionaries/serverSupplies.ky';
import { serverSuppliesRu } from '@/app/_components/i18n/dictionaries/serverSupplies.ru';
import { LOCALE_HEADER } from '@/lib/localeHeader';

export type ServerLocale = 'ru' | 'ky' | 'en';

type Dictionary = Readonly<Record<string, string>>;

const RU: Dictionary = { ...serverCommonRu, ...serverAuthRu, ...serverBookingRu, ...serverStaffRu, ...serverBusinessRu, ...serverAdminRu, ...serverBillingRu, ...serverQueueRu, ...serverDayOffRu, ...serverSuppliesRu, ...serverFavoritesRu, ...serverReturnRemindersRu, ...serverClientsRu, ...serverReportsRu, ...serverAssistantRu, ...serverClientAssistantRu, ...serverSectionsRu, ...serverAdministratorsRu, ...serverReceptionRu, ...serverCertificatesRu };
const TRANSLATIONS: Record<'ky' | 'en', Dictionary> = {
    ky: { ...serverCommonKy, ...serverAuthKy, ...serverBookingKy, ...serverStaffKy, ...serverBusinessKy, ...serverAdminKy, ...serverBillingKy, ...serverQueueKy, ...serverDayOffKy, ...serverSuppliesKy, ...serverFavoritesKy, ...serverReturnRemindersKy, ...serverClientsKy, ...serverReportsKy, ...serverAssistantKy, ...serverClientAssistantKy, ...serverSectionsKy, ...serverAdministratorsKy, ...serverReceptionKy, ...serverCertificatesKy },
    en: { ...serverCommonEn, ...serverAuthEn, ...serverBookingEn, ...serverStaffEn, ...serverBusinessEn, ...serverAdminEn, ...serverBillingEn, ...serverQueueEn, ...serverDayOffEn, ...serverSuppliesEn, ...serverFavoritesEn, ...serverReturnRemindersEn, ...serverClientsEn, ...serverReportsEn, ...serverAssistantEn, ...serverClientAssistantEn, ...serverSectionsEn, ...serverAdministratorsEn, ...serverReceptionEn, ...serverCertificatesEn },
};

/** All server messages by locale, for the dictionary test. */
export const serverDictionaries: Readonly<Record<ServerLocale, Dictionary>> = { ru: RU, ...TRANSLATIONS };

/** The response fields that carry text for people. */
const MESSAGE_FIELDS = ['message', 'error'] as const;
/** Bigger bodies are data, not messages; they are not read twice. */
const MAX_BODY_LENGTH = 64 * 1024;
const CYRILLIC = /[А-Яа-яЁё]/;
const PLACEHOLDER = /\{([a-zA-Z][a-zA-Z0-9_]*)\}/g;

type Pattern = { key: string; regex: RegExp; names: string[]; fixedLength: number };

let exact: Map<string, string> | undefined;
let patterns: Pattern[] = [];
/** Responses this module already returned: nested wrappers do the work once. */
const localized = new WeakSet<Response>();

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Exact Russian text -> key, and the patterns, the most fixed text first. */
function index(): Map<string, string> {
    if (exact) return exact;
    const map = new Map<string, string>();
    const list: Pattern[] = [];
    for (const [key, value] of Object.entries(RU)) {
        const names = [...value.matchAll(PLACEHOLDER)].map((match) => match[1]);
        if (names.length === 0) {
            map.set(value, key);
            continue;
        }
        const fixed = value.split(PLACEHOLDER).filter((_, i) => i % 2 === 0);
        const fixedLength = fixed.join('').trim().length;
        // A pattern without fixed text would match any message.
        if (fixedLength < 4) continue;
        list.push({ key, names, fixedLength, regex: new RegExp(`^${fixed.map(escapeRegExp).join('([\\s\\S]+?)')}$`) });
    }
    patterns = list.sort((a, b) => b.fixedLength - a.fixedLength);
    exact = map;
    return map;
}

/** The dictionary key of a Russian message and the values of its placeholders, or null. */
function lookup(message: string): { key: string; values: Record<string, string> } | null {
    const key = index().get(message);
    if (key) return { key, values: {} };
    for (const pattern of patterns) {
        const match = pattern.regex.exec(message);
        if (!match) continue;
        return { key: pattern.key, values: Object.fromEntries(pattern.names.map((name, i) => [name, match[i + 1]])) };
    }
    return null;
}

/** The message in `locale`, or the message itself when it is Russian or not in the dictionaries. */
export function translateServerMessage(message: string, locale: ServerLocale): string {
    if (locale === 'ru' || !message) return message;
    const found = lookup(message);
    const template = found ? TRANSLATIONS[locale][found.key] : undefined;
    if (!found || !template) return message;
    return template.replace(PLACEHOLDER, (whole, name: string) => found.values[name] ?? whole);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** A string the dictionaries have a translation for. */
function known(value: unknown): value is string {
    return typeof value === 'string' && value !== '' && lookup(value) !== null;
}

/** True for a message the server dictionaries know (exactly or by pattern): text written for people. */
export function isServerMessage(value: unknown): value is string {
    return known(value);
}

/** The body of a copy of the response, or null once it is longer than `limit` characters. */
async function readUpTo(response: Response, limit: number): Promise<string | null> {
    const reader = response.clone().body?.getReader();
    if (!reader) return '';
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        text += decoder.decode(value, { stream: true });
        if (text.length > limit) {
            // Only the copy stops; the original body keeps streaming. Not awaited: a cancelled tee
            // branch settles when the other one is done.
            reader.cancel().catch(() => undefined);
            return null;
        }
    }
}

function isServerLocale(value: unknown): value is ServerLocale {
    return value === 'ru' || value === 'ky' || value === 'en';
}

/**
 * The language of the current request: the `X-Kezek-Locale` header (the mobile app, some website
 * requests), then the `kezek_lang` cookie (the website). The header comes first: on Android the app's
 * requests also carry the cookies of its WebView (the map sets kezek_lang), which must not
 * override the language the app asks for. Null outside a request or when neither can be read: what is
 * stored for later must not turn «unknown» into Russian.
 */
export async function knownRequestLocale(): Promise<ServerLocale | null> {
    try {
        const { headers } = await import('next/headers');
        const value = (await headers()).get(LOCALE_HEADER)?.trim().toLowerCase();
        if (isServerLocale(value)) return value;
    } catch {
        // Outside a request scope: fall through to the cookie.
    }
    try {
        const { getLocaleFromCookieServer } = await import('@/lib/cookies');
        const cookie = await getLocaleFromCookieServer();
        if (cookie) return cookie;
    } catch {
        // No cookie store.
    }
    return null;
}

/** The language of the current request (knownRequestLocale), Russian when it is not known. */
export async function requestLocale(): Promise<ServerLocale> {
    return (await knownRequestLocale()) ?? 'ru';
}

/**
 * The response with its `message`, `error` and validation issue messages in the language of the
 * request (see the module comment). `locale` overrides the cookie and the header.
 */
export async function localizeApiResponse<R extends Response>(response: R, locale?: ServerLocale): Promise<R> {
    try {
        if (localized.has(response)) return response;
        localized.add(response);
        if (!(response.headers.get('content-type') ?? '').includes('application/json')) return response;
        const text = await readUpTo(response, MAX_BODY_LENGTH);
        if (text === null || !CYRILLIC.test(text)) return response;
        const body: unknown = JSON.parse(text);
        if (!isRecord(body)) return response;
        const fields = MESSAGE_FIELDS.filter((field) => known(body[field]));
        // Validation failures list their issues in details.errors[].message (validateRequest).
        const details = isRecord(body.details) ? body.details : undefined;
        const issues = Array.isArray(details?.errors) ? details.errors : [];
        const issueCount = issues.filter((issue) => isRecord(issue) && known(issue.message)).length;
        if (fields.length === 0 && issueCount === 0) return response;
        // The cookie is read only for a message the dictionaries know.
        const target = locale ?? await requestLocale();
        if (target === 'ru') return response;
        const translated: Record<string, unknown> = { ...body };
        for (const field of fields) translated[field] = translateServerMessage(body[field] as string, target);
        if (details && issueCount > 0) {
            translated.details = {
                ...details,
                errors: issues.map((issue) => (isRecord(issue) && known(issue.message)
                    ? { ...issue, message: translateServerMessage(issue.message, target) }
                    : issue)),
            };
        }
        const headers = new Headers(response.headers);
        headers.delete('content-length');
        const result = new NextResponse(JSON.stringify(translated), {
            status: response.status,
            statusText: response.statusText,
            headers,
        });
        localized.add(result);
        return result as unknown as R;
    } catch {
        return response;
    }
}

/** A route handler whose JSON messages follow the language of the request. */
export function withLocalizedMessages<A extends unknown[], R extends Response>(
    handler: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> {
    return async (...args: A) => localizeApiResponse(await handler(...args));
}
