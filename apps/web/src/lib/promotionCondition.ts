import { formatPromotionCondition, type PromotionLike } from '@shared-client/promotions';

type Translate = (key: string, fallback?: string) => string;
type Locale = 'ru' | 'ky' | 'en';

/**
 * The condition a client reads for a promotion (R9): «Каждый 5-й визит в этом филиале — бесплатно»,
 * «Скидка 20% на первый визит в салон». Null for a hidden type or invalid params: such a promotion is not shown.
 * The texts are the promotion.* dictionary, the same keys and words as the app.
 */
export function promotionConditionText(promotion: PromotionLike, t: Translate): string | null {
    return formatPromotionCondition(promotion, {
        freeAfterN: t('promotion.condition.freeAfterN', 'Каждый {n}-й визит в этом филиале — бесплатно'),
        firstVisit: t('promotion.condition.firstVisit', 'Скидка {percent}% на первый визит в салон'),
    });
}

/** The owner's title in the reader's language, Russian when there is no translation (R12). */
export function promotionTitle(
    promotion: { title_ru?: string | null; title_ky?: string | null; title_en?: string | null },
    locale: Locale,
): string | null {
    const localized = locale === 'ky' ? promotion.title_ky : locale === 'en' ? promotion.title_en : null;
    return localized?.trim() || promotion.title_ru?.trim() || null;
}

/** «Title — condition», or only the condition when the title says the same or is empty. */
export function promotionLine(
    promotion: PromotionLike & { title_ru?: string | null; title_ky?: string | null; title_en?: string | null },
    t: Translate,
    locale: Locale,
): string | null {
    const condition = promotionConditionText(promotion, t);
    if (!condition) return null;
    const title = promotionTitle(promotion, locale);
    return title && title.toLowerCase() !== condition.toLowerCase() ? `${title} — ${condition}` : condition;
}
