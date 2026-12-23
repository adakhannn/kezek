import { finite, formatMoney, formatPercentOf, type Translate } from '@/lib/finance/financeFormat';

/**
 * Finance sentences of the cabinet pages. Apart from financeFormat.ts, which the client's pages load too:
 * the texts used here (finance.*) reach only the pages inside <WorkTexts>.
 */

/** Minutes as people say them, the same as in the app: «45 мин», «8 ч», «9 ч 22 мин». */
export function formatMinutes(minutes: number | null | undefined, t: Translate): string {
    const total = Math.max(0, Math.round(finite(minutes)));
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    return [
        hours > 0 ? t('finance.hoursValue', '{hours} ч').replace('{hours}', String(hours)) : '',
        rest > 0 || hours === 0 ? `${rest} ${t('finance.minutes', 'min')}` : '',
    ].filter(Boolean).join(' ');
}

/** The hours of a shift, kept as a decimal number: 7.5 is «7 ч 30 мин». */
export function formatHours(hours: number | null | undefined, t: Translate): string {
    return formatMinutes(finite(hours) * 60, t);
}

/**
 * What the business gets, taken apart: «740 сом (38,1%) + расходники 100 сом». The masters' part and the
 * first number add up to the revenue; consumables are paid on top. Null without consumables.
 */
export function salonShareWithConsumables(
    totalSalon: number, consumables: number, turnover: number, locale: string | null | undefined, t: Translate,
): string | null {
    if (!(consumables > 0)) return null;
    return t('finance.share.salonWithConsumables', '{share} ({percent}) + {amount}')
        .replace('{share}', formatMoney(totalSalon - consumables, locale, t))
        .replace('{percent}', formatPercentOf(totalSalon - consumables, turnover, locale))
        .replace('{amount}', formatMoney(consumables, locale, t));
}
