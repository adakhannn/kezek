import { notificationText, type NotificationLocale, type NotificationTextKey } from '@/lib/notifications/notificationText';

/**
 * Texts of a return reminder (return reminders CONTRACT §3B «Texts»): «Прошло {period} после «{service}» у мастера
 * {master} в {business}. Записаться снова?» in the client's language (serverNotifications.*).
 */

type PluralForm = 'one' | 'few' | 'many';

/** Russian one/few/many; Kyrgyz has no plural forms; English one/other. */
export function returnPeriodPluralForm(locale: NotificationLocale, n: number): PluralForm {
    if (locale === 'en') return n === 1 ? 'one' : 'many';
    if (locale === 'ky') return 'many';
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return 'one';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few';
    return 'many';
}

/**
 * The time since the last visit in words: under 14 days in days; a whole number of weeks up to 9 weeks in weeks;
 * from 60 days in months (days / 30, rounded); otherwise in weeks (days / 7, rounded). «13 дней», «4 недели»,
 * «6 недель» (45), «2 месяца» (60), «12 месяцев» (365).
 */
export function formatReturnPeriod(days: number, locale: NotificationLocale): string {
    const whole = Math.max(0, Math.round(days));
    let unit: 'days' | 'weeks' | 'months';
    let count: number;
    if (whole < 14) { unit = 'days'; count = whole; }
    else if (whole % 7 === 0 && whole <= 63) { unit = 'weeks'; count = whole / 7; }
    else if (whole >= 60) { unit = 'months'; count = Math.round(whole / 30); }
    else { unit = 'weeks'; count = Math.round(whole / 7); }
    const key = `server.notifications.returnPeriod.${unit}.${returnPeriodPluralForm(locale, count)}` as NotificationTextKey;
    return notificationText(locale, key, { count });
}

export type ReturnReminderTextInput = {
    elapsedDays: number;
    service: { name_ru: string; name_ky?: string | null; name_en?: string | null } | null;
    master: string | null;
    business: string | null;
};

/** The service name in the locale, else Russian, else the word «услуга». */
function serviceName(service: ReturnReminderTextInput['service'], locale: NotificationLocale): string {
    const localized = locale === 'ky' ? service?.name_ky : locale === 'en' ? service?.name_en : null;
    if (localized?.trim()) return localized.trim();
    return service?.name_ru?.trim() || notificationText(locale, 'server.notifications.service');
}

export function returnReminderTexts(input: ReturnReminderTextInput, locale: NotificationLocale) {
    const period = formatReturnPeriod(input.elapsedDays, locale);
    const service = serviceName(input.service, locale);
    const master = input.master?.trim() || notificationText(locale, 'server.notifications.master');
    const business = input.business?.trim() || notificationText(locale, 'server.notifications.business');
    return {
        period,
        service,
        master,
        business,
        body: notificationText(locale, 'server.notifications.returnReminderBody', { period, service, master, business }),
        action: notificationText(locale, 'server.notifications.returnReminderAction'),
        stop: notificationText(locale, 'server.notifications.returnReminderStop'),
    };
}
