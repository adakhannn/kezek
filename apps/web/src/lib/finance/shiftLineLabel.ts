import { formatMoney } from '@/lib/finance/financeFormat';

type Translate = (key: string, fallback: string) => string;

export type ShiftLineBenefit = {
    discountAmount: number | null | undefined;
    /** R11: 'package' = a club card, 'promotion' = a promotion (older servers send only this). */
    discountSource?: 'package' | 'promotion' | null;
    benefitKind?: 'prepaid' | 'discount_card' | 'promotion' | null;
    benefitName?: string | null;
    benefitNameKy?: string | null;
    benefitNameEn?: string | null;
    packageAmount?: number | null;
    serviceAmount?: number | null;
};

/**
 * The benefit note under a shift line, the same on the site and in the app (visit packages fix pack):
 * «Скидка по клубной карте «План»: 100 сом — оплачивает салон», «Визит по пакету «План»» (with the visit value when the
 * line also has other services) or «Скидка по акции: …». Null when the line has no benefit.
 */
export function shiftLineBenefitLabel(line: ShiftLineBenefit, locale: string, t: Translate): string | null {
    const name = ((locale === 'ky' ? line.benefitNameKy : locale === 'en' ? line.benefitNameEn : null) || line.benefitName || '').trim();
    const discount = Number(line.discountAmount ?? 0);
    const packageAmount = Number(line.packageAmount ?? 0);
    if (line.benefitKind === 'prepaid' && packageAmount > 0 && name) {
        const covered = Number(line.serviceAmount ?? packageAmount) > packageAmount;
        return covered
            ? t('finance.packageVisitLineAmount', 'Визит по пакету «{plan}»: {amount}').replace('{plan}', name).replace('{amount}', formatMoney(packageAmount, locale, t))
            : t('finance.packageVisitLine', 'Визит по пакету «{plan}»').replace('{plan}', name);
    }
    if (discount <= 0) return null;
    const amount = formatMoney(discount, locale, t);
    const card = line.benefitKind ? line.benefitKind === 'discount_card' : line.discountSource === 'package';
    if (card && name) {
        return t('finance.discountLineClubCard', 'Скидка по клубной карте «{plan}»: {amount} — оплачивает бизнес').replace('{plan}', name).replace('{amount}', amount);
    }
    if (card) return t('finance.discountLineCard', 'Скидка по карте: {amount} — оплачивает бизнес').replace('{amount}', amount);
    return t('finance.discountLine', 'Скидка по акции: {amount} — оплачивает бизнес').replace('{amount}', amount);
}
