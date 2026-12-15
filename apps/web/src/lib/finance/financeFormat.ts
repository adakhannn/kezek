/**
 * Money and hours on the finance pages (staff shift, business finance, staff finance), in the UI
 * language: «1 200 сом» (no «,00» for whole som, «1 200,50 сом» with tyiyn), «7,5 ч».
 */

type Translate = (key: string, fallback: string) => string;

/**
 * The Intl locale for NUMBERS in a UI language: en groups with a comma, ru/ky with a space and a decimal comma.
 * Kyrgyz uses ru-RU on purpose: Chrome has no Kyrgyz data and would format in the browser's own language.
 * Dates go through formatLocalizedDate (lib/kyDateFormat.ts).
 */
export function financeIntlLocale(locale: string | null | undefined): string {
    if (locale === 'en') return 'en-US';
    return 'ru-RU';
}

function finite(value: number | null | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** «1 200» or «1 200,50» (en «1,200» / «1,200.50»): two decimals only when there are tyiyn. A negative amount takes the
 * typographic minus «−1 200» (U+2212), as in the app, not the hyphen Intl writes. */
export function formatMoneyAmount(value: number | null | undefined, locale: string | null | undefined): string {
    const cents = Math.round(finite(value) * 100);
    const fraction = cents % 100 === 0 ? 0 : 2;
    return new Intl.NumberFormat(financeIntlLocale(locale), {
        minimumFractionDigits: fraction,
        maximumFractionDigits: fraction,
    }).format(cents / 100).replace(/^[-−]/, '−');
}

/**
 * Money for a CSV file: «1200» or «1200.50», a dot, no grouping and no currency, so a spreadsheet reads
 * it as a number. Rounded to tyiyn half up like the rest of the finance code (core-domain money.ts).
 */
export function formatMoneyPlain(value: number | null | undefined): string {
    const cents = Math.round(finite(value) * 100);
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(cents);
    const whole = Math.floor(abs / 100);
    const rest = abs % 100;
    return rest === 0 ? sign + whole : sign + whole + '.' + String(rest).padStart(2, '0');
}

/** «1 200 сом» / «1,200 som». */
export function formatMoney(value: number | null | undefined, locale: string | null | undefined, t: Translate): string {
    return t('finance.money', '{amount} сом').replace('{amount}', formatMoneyAmount(value, locale));
}

/** A share of a total in the UI language: «12,5%», «40%» (en «12.5%»); «0%» when the total is not positive. */
export function formatPercentOf(value: number, total: number, locale: string | null | undefined): string {
    if (!(total > 0)) return '0%';
    return new Intl.NumberFormat(financeIntlLocale(locale), { maximumFractionDigits: 1 }).format((finite(value) / total) * 100) + '%';
}

/** «7,5 ч» / «7.5 h»: at most one decimal, none for whole hours. */
export function formatHours(hours: number | null | undefined, locale: string | null | undefined, t: Translate): string {
    const value = new Intl.NumberFormat(financeIntlLocale(locale), { maximumFractionDigits: 1 }).format(finite(hours));
    return t('finance.hoursValue', '{hours} ч').replace('{hours}', value);
}
