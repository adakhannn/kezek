/**
 * Money and hours on the finance pages (staff shift, business finance, staff finance), in the UI
 * language: «1 200 сом» (no «,00» for whole som, «1 200,50 сом» with tyiyn), «7,5 ч».
 */

type Translate = (key: string, fallback: string) => string;

/** The Intl locale of a UI language: en groups with a comma, ru/ky with a space and a decimal comma. */
export function financeIntlLocale(locale: string | null | undefined): string {
    if (locale === 'en') return 'en-US';
    if (locale === 'ky') return 'ky-KG';
    return 'ru-RU';
}

function finite(value: number | null | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** «1 200» or «1 200,50» (en «1,200» / «1,200.50»): two decimals only when there are tyiyn. */
export function formatMoneyAmount(value: number | null | undefined, locale: string | null | undefined): string {
    const cents = Math.round(finite(value) * 100);
    const fraction = cents % 100 === 0 ? 0 : 2;
    return new Intl.NumberFormat(financeIntlLocale(locale), {
        minimumFractionDigits: fraction,
        maximumFractionDigits: fraction,
    }).format(cents / 100);
}

/** «1 200 сом» / «1,200 som». */
export function formatMoney(value: number | null | undefined, locale: string | null | undefined, t: Translate): string {
    return t('finance.money', '{amount} сом').replace('{amount}', formatMoneyAmount(value, locale));
}

/** «7,5 ч» / «7.5 h»: at most one decimal, none for whole hours. */
export function formatHours(hours: number | null | undefined, locale: string | null | undefined, t: Translate): string {
    const value = new Intl.NumberFormat(financeIntlLocale(locale), { maximumFractionDigits: 1 }).format(finite(hours));
    return t('finance.hoursValue', '{hours} ч').replace('{hours}', value);
}
