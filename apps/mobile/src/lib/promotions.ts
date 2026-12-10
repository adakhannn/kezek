import { formatInTimeZone } from 'date-fns-tz';
import {
    formatPromotionCondition,
    isClientVisiblePromotion,
    isPromotionValidOnDay,
    isSupportedPromotionType,
    PROMOTION_PERCENT_MAX,
    PROMOTION_PERCENT_MIN,
    PROMOTION_VISIT_COUNT_MAX,
    PROMOTION_VISIT_COUNT_MIN,
    SUPPORTED_PROMOTION_TYPES,
    type PromotionLike,
    type SupportedPromotionType,
} from '@shared-client/promotions';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import type { Translate } from '../i18n';
import { getPromotionTitle } from '../utils/i18n';

/*
 * Promotions fix pack (R1, R2, R6, R9, R12) in the app: the shared rules (@shared-client/promotions,
 * the same as the website and the API) with the app's dictionary and the business-local "today".
 */

export { isSupportedPromotionType, SUPPORTED_PROMOTION_TYPES, type SupportedPromotionType };

/** R2: N of «каждый N-й визит», an integer 2..1000; a discount percent, an integer 1..100. */
export const VISIT_COUNT_MIN = PROMOTION_VISIT_COUNT_MIN;
export const VISIT_COUNT_MAX = PROMOTION_VISIT_COUNT_MAX;
export const DISCOUNT_MIN = PROMOTION_PERCENT_MIN;
export const DISCOUNT_MAX = PROMOTION_PERCENT_MAX;

/**
 * The condition of a promotion as clients read it everywhere (R9): «Каждый 7-й визит в этом филиале —
 * бесплатно», «Скидка 20% на первый визит в салон». Null for a hidden type or broken parameters (the
 * server does not apply those either).
 */
export function promotionCondition(promotion: PromotionLike, t: Translate): string | null {
    return formatPromotionCondition(promotion, {
        freeAfterN: t('promotion.condition.freeAfterN'),
        firstVisit: t('promotion.condition.firstVisit'),
    });
}

type DatedPromotion = PromotionLike & { valid_from?: string | null; valid_to?: string | null };

/** Today as YYYY-MM-DD in the business time zone (R6: validity is a business-local day). */
export function businessToday(timeZone: string | null | undefined, now: Date = new Date()): string {
    return formatInTimeZone(now, resolveBusinessTimeZone(timeZone), 'yyyy-MM-dd');
}

/**
 * What a client may be shown (R1, R2, R12): a supported type with valid parameters, inside its dates
 * on the business-local `today`. RLS already does this for clients; owners, managers and super-admins
 * read every row of their business through the manage policy, so the app filters again.
 */
export function isPromotionShownToClients(promotion: DatedPromotion, today: string): boolean {
    return isClientVisiblePromotion(promotion) && isPromotionValidOnDay(promotion, today);
}

export function promotionsShownToClients<T extends DatedPromotion>(promotions: readonly T[], today: string): T[] {
    return promotions.filter((promotion) => isPromotionShownToClients(promotion, today));
}

type TitledPromotion = PromotionLike & { title_ru?: string | null; title_ky?: string | null; title_en?: string | null };

/**
 * One line for a promotion with its condition (R9): the owner's title in the client's language, then
 * the condition when it says something the title does not. '' when there is neither.
 */
export function promotionSummary(promotion: TitledPromotion, t: Translate): string {
    const title = getPromotionTitle(promotion, t.locale).trim();
    const condition = promotionCondition(promotion, t);
    if (title && condition && title.toLocaleLowerCase() !== condition.toLocaleLowerCase()) return `${title} — ${condition}`;
    return title || condition || '';
}
