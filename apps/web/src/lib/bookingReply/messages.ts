import { serverBookingReplyEn } from '@/app/_components/i18n/dictionaries/serverBookingReply.en';
import { serverBookingReplyKy } from '@/app/_components/i18n/dictionaries/serverBookingReply.ky';
import { serverBookingReplyRu } from '@/app/_components/i18n/dictionaries/serverBookingReply.ru';
import type { ReportsLocale } from '@/lib/reports/reportsTypes';

type Key = keyof typeof serverBookingReplyRu extends `server.bookingReply.${infer Name}` ? Name : never;
const DICTIONARIES: Record<ReportsLocale, Record<keyof typeof serverBookingReplyRu, string>> = {
    ru: serverBookingReplyRu, ky: serverBookingReplyKy, en: serverBookingReplyEn,
};

export function bookingReplyText(locale: ReportsLocale, key: Key, values: Record<string, string> = {}): string {
    return DICTIONARIES[locale][`server.bookingReply.${key}`].replace(/\{([a-z]+)\}/g, (match, name: string) => values[name] ?? match);
}
