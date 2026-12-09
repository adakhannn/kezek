import {
    RETURN_REMINDER_DAYS_MAX,
    RETURN_REMINDER_DAYS_MIN,
    type ReturnReminderOpenView,
    type ReturnReminderServiceName,
} from '@shared-client/returnReminders';
import { formatVisitDate, type VisitLocale } from '@shared-client/visitFormat';

import { fill, plural, type SuppliesLocale } from '@/lib/supplies/suppliesView';

/**
 * Pure texts of the site's return-reminder UI (return reminders CONTRACT §3B texts, §5B): the period «4
 * недели» by the server's rule (`formatReturnPeriod` of returnReminderText.ts), the page sentence and the
 * owner's term field. No React.
 */

export type ReturnRemindersT = (key: string, fallback?: string) => string;

export function visitLocale(locale: string): VisitLocale {
    return locale === 'ky' || locale === 'en' ? locale : 'ru';
}

/**
 * «7 дней» / «4 недели» / «2 месяца»: under 14 days → days; a whole number of weeks up to 63 days → weeks;
 * from 60 days → months (days / 30, rounded); otherwise weeks (days / 7, rounded).
 */
export function returnPeriodParts(days: number): { unit: 'days' | 'weeks' | 'months'; count: number } {
    const value = Math.max(0, Math.round(days));
    if (value < 14) return { unit: 'days', count: value };
    if (value % 7 === 0 && value <= 63) return { unit: 'weeks', count: value / 7 };
    if (value >= 60) return { unit: 'months', count: Math.round(value / 30) };
    return { unit: 'weeks', count: Math.round(value / 7) };
}

export function formatReturnPeriod(days: number, locale: string, t: ReturnRemindersT): string {
    const { unit, count } = returnPeriodParts(days);
    return plural(t, visitLocale(locale) as SuppliesLocale, `returnReminders.period.${unit}`, count);
}

export function serviceNameFor(service: ReturnReminderServiceName | null, locale: string): string | null {
    if (!service) return null;
    if (locale === 'ky' && service.nameKy) return service.nameKy;
    if (locale === 'en' && service.nameEn) return service.nameEn;
    return service.nameRu || null;
}

/** «Прошло 4 недели после «Стрижка» у мастера Азамат в Barber X.» */
export function returnReminderSentence(view: ReturnReminderOpenView, locale: string, t: ReturnRemindersT): string {
    const service = serviceNameFor(view.service, locale);
    const values = {
        period: formatReturnPeriod(view.elapsedDays, locale, t),
        master: view.staffName,
        business: view.businessName,
        service: service ?? '',
    };
    return fill(t(service ? 'returnReminders.page.text' : 'returnReminders.page.textNoService'), values);
}

/** «Последний визит 12 нояб.» in the business zone. */
export function lastVisitLine(view: ReturnReminderOpenView, locale: string, t: ReturnRemindersT): string {
    return fill(t('returnReminders.page.lastVisit'), { date: formatVisitDate(view.lastVisitAt, visitLocale(locale), view.timeZone) });
}

/**
 * The owner's day field: '' → null («Только по срокам услуг» where allowed), a whole number 7..365 →
 * the number, anything else → 'invalid'.
 */
export function parseReturnDays(raw: string): number | null | 'invalid' {
    const text = raw.trim();
    if (!text) return null;
    if (!/^\d+$/.test(text)) return 'invalid';
    const value = Number(text);
    return value >= RETURN_REMINDER_DAYS_MIN && value <= RETURN_REMINDER_DAYS_MAX ? value : 'invalid';
}
