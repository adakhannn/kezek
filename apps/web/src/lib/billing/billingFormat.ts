import type { BillingPlanName, BillingTaxLine } from '@/lib/billing/billingTypes';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

/**
 * Formatting of the tariff pages (client-safe): money in som from tyiyn, plan names in the UI
 * language, dates in Bishkek time, the tax wording of the seller's tax profile.
 */

export type BillingLocale = 'ru' | 'ky' | 'en';
export type Translate = (key: string, fallback?: string) => string;

/** Kezek bills in Kyrgyzstan: invoice and period dates are shown on the Bishkek calendar. */
export const BILLING_TIME_ZONE = 'Asia/Bishkek';

/** «2 490» or «123,45» (en: «2,490», «123.45»): two decimals only when there are tyiyn. */
export function formatSomNumber(tyiyn: number, locale: BillingLocale | string): string {
    const value = Number.isFinite(tyiyn) ? Math.round(tyiyn) : 0;
    const fraction = value % 100 === 0 ? 0 : 2;
    return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ru-RU', {
        minimumFractionDigits: fraction,
        maximumFractionDigits: fraction,
    }).format(value / 100);
}

/**
 * A count (quotas, limits, usage) with the same thousands separator as the money: «1 000» (no-break space) in ru and
 * ky, «1,000» in en, as the app's formatNumber.
 */
export function formatCount(value: number, locale: BillingLocale | string): string {
    return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ru-RU', { maximumFractionDigits: 0 }).format(Number.isFinite(value) ? value : 0);
}

/** An amount in tyiyn as «990 сом» / «990 som». */
export function formatTyiyn(tyiyn: number, locale: BillingLocale | string, t: Translate): string {
    return t('billing.money.som', '{amount} сом').replace('{amount}', formatSomNumber(tyiyn, locale));
}

/** A whole-som price (the plan catalog) as «2 490 сом». */
export function formatSom(som: number, locale: BillingLocale | string, t: Translate): string {
    return formatTyiyn(Math.round(som * 100), locale, t);
}

/** The plan name in the UI language; the code when the name is unknown. */
export function planDisplayName(plan: Partial<BillingPlanName> | null | undefined, locale: BillingLocale | string, code?: string | null): string {
    if (!plan) return code ?? '';
    const name = locale === 'en' ? plan.name_en : locale === 'ky' ? plan.name_ky : plan.name_ru;
    return name || plan.name_ru || plan.code || code || '';
}

/** A plan name from a catalog by code. */
export function planNameByCode(plans: readonly BillingPlanName[], code: string | null | undefined, locale: BillingLocale | string): string {
    if (!code) return '';
    return planDisplayName(plans.find(plan => plan.code === code), locale, code);
}

/** A timestamp as a Bishkek calendar date («2 декабря 2026»), or with the time. */
export function formatBillingDate(value: string | null | undefined, locale: BillingLocale | string, withTime = false): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return formatLocalizedDate(date, locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
        timeZone: BILLING_TIME_ZONE,
    });
}

/** A calendar day «YYYY-MM-DD» (a bank statement date) without a time zone shift. */
export function formatBillingDay(value: string | null | undefined, locale: BillingLocale | string): string {
    if (!value) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatBillingDate(value, locale);
    return formatLocalizedDate(new Date(`${value}T12:00:00Z`), locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Whole days left until `value` (0 when it has passed); a part of a day counts as a day. */
export function daysUntil(value: string | null | undefined, now: number = Date.now()): number {
    if (!value) return 0;
    const at = Date.parse(value);
    if (!Number.isFinite(at)) return 0;
    return Math.max(0, Math.ceil((at - now) / 86_400_000));
}

/** Today in Bishkek as YYYY-MM-DD (the default payment date of the «Я оплатил» form). */
export function bishkekToday(now: Date = new Date()): string {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: BILLING_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** «НДС не облагается» or «Цена включает НДС 12 % и НсП 2 %» from a tax profile or an invoice tax line. */
export function taxWording(tax: Pick<BillingTaxLine, 'mode' | 'vat_percent' | 'sales_tax_percent'> | { mode: string; vat_percent: number | null; sales_tax_percent: number | null } | null | undefined, t: Translate): string {
    if (!tax || tax.mode !== 'vat_included') return t('billing.tax.none', 'НДС не облагается');
    return t('billing.tax.included', 'Цена включает НДС {vat} % и НсП {salesTax} %')
        .replace('{vat}', String(tax.vat_percent ?? 0))
        .replace('{salesTax}', String(tax.sales_tax_percent ?? 0));
}
