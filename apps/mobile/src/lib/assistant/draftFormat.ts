import { formatInTimeZone } from 'date-fns-tz';
import { enUS, ru } from 'date-fns/locale';

import type { Translate } from '../../i18n';
import { formatKyDate } from '../../i18n/kyDate';
import type { Locale } from '../../i18n/locale';
import { formatTime } from '../../utils/format';
import type { DraftSummary } from './sse';

/**
 * The line of a booking draft card, as the website's formatDraftSummary (owner) and formatClientDraft (client):
 * «Айгуль Б. · Стрижка · Азамат · чт, 18 дек., 14:00–15:00 · 800 сом» in the business time zone. The client card
 * has no client part. No Intl: Kyrgyz goes through formatKyDate, as everywhere in the app.
 */
export function formatDraftWhen(summary: DraftSummary, locale: Locale): string {
    const tz = summary.tz || 'Asia/Bishkek';
    try {
        const start = new Date(summary.start_at);
        const end = new Date(summary.end_at);
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new Error('bad date');
        return `${formatShortDay(start, tz, locale)}, ${formatTime(start, tz)}–${formatTime(end, tz)}`;
    } catch {
        return summary.start_at.slice(0, 16).replace('T', ' ');
    }
}

function formatShortDay(date: Date, tz: string, locale: Locale): string {
    if (locale === 'ky') return formatKyDate(date, { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz });
    return locale === 'en'
        ? formatInTimeZone(date, tz, 'EEE, MMM d', { locale: enUS })
        : formatInTimeZone(date, tz, 'EEEEEE, d MMM', { locale: ru });
}

/** «пн, 21 дек., 10:00» in the business time zone: a time button of the booking chat and the words it sends. */
export function formatSlot(start: string, tz: string, locale: Locale): string {
    const date = new Date(start);
    return Number.isNaN(date.getTime()) ? start.slice(0, 16).replace('T', ' ') : `${formatShortDay(date, tz, locale)}, ${formatTime(date, tz)}`;
}

function priceText(summary: DraftSummary, som: string): string {
    if (summary.price_to > summary.price_from) return `${summary.price_from}–${summary.price_to} ${som}`;
    return summary.price_from > 0 ? `${summary.price_from} ${som}` : '';
}

/** The owner card («Помощник», v2): the client first. */
export function formatDraftSummary(summary: DraftSummary, locale: Locale, t: Translate): string {
    return [
        summary.client.name ?? t(summary.client.new ? 'assistant.draft.newClient' : 'assistant.draft.clientUnnamed'),
        summary.services.map((service) => service.name).join(' + '),
        summary.staff_name ?? '',
        summary.multi_branch ? summary.branch_name ?? '' : '',
        formatDraftWhen(summary, locale),
        priceText(summary, t('assistant.draft.som')),
    ].filter(Boolean).join(' · ');
}

/** The client card («Записаться в чате», v3): the booking is the client's own. */
export function formatClientDraft(summary: DraftSummary, locale: Locale, t: Translate): string {
    return [
        summary.visitor_name ? t('clientChat.draft.for', { name: summary.visitor_name }) : '',
        summary.services.map((service) => service.name).join(' + '),
        summary.staff_name ?? '',
        summary.multi_branch ? summary.branch_name ?? '' : '',
        formatDraftWhen(summary, locale),
        priceText(summary, t('clientChat.draft.som')),
    ].filter(Boolean).join(' · ');
}

/** The same rule as the server (normalizeClientName): letters, spaces, hyphen, apostrophe; at most 60. */
const NAME = /^\p{L}[\p{L}\p{M}' \u2019-]*$/u;
export function draftNameOk(raw: string): boolean {
    const name = raw.trim().replace(/\s+/g, ' ');
    return name.length >= 1 && name.length <= 60 && NAME.test(name);
}

/** «1 января» / «1-январь» / «January 1»: the day a monthly limit renews ({date} of the quota texts). */
export function formatDayMonth(iso: string | null, locale: Locale, timeZone?: string | null): string {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const tz = timeZone || 'Asia/Bishkek';
    try {
        if (locale === 'ky') return formatKyDate(date, { day: 'numeric', month: 'long', timeZone: tz });
        if (locale === 'en') return formatInTimeZone(date, tz, 'MMMM d', { locale: enUS });
        return formatInTimeZone(date, tz, 'd MMMM', { locale: ru });
    } catch {
        return iso.slice(0, 10);
    }
}
