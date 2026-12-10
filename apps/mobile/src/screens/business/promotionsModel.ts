/** The website's /b/<slug>/promotions page (PromotionsPageClient.tsx): grouping and texts. */
import type { Translate } from '../../i18n';
import { promotionCondition } from '../../lib/promotions';
import { formatPromotionDate, type BusinessPageBranch, type BusinessPagePromotion } from './businessPageModel';

export type PromotionGroup = { branchId: string; branch: BusinessPageBranch | null; promotions: BusinessPagePromotion[] };

/** Promotions by branch, branches in the order their first promotion comes (newest first). */
export function groupPromotionsByBranch(promotions: BusinessPagePromotion[], branches: BusinessPageBranch[]): PromotionGroup[] {
    const groups = new Map<string, PromotionGroup>();
    for (const promotion of promotions) {
        let group = groups.get(promotion.branch_id);
        if (!group) {
            group = { branchId: promotion.branch_id, branch: branches.find((branch) => branch.id === promotion.branch_id) ?? null, promotions: [] };
            groups.set(promotion.branch_id, group);
        }
        group.promotions.push(promotion);
    }
    return [...groups.values()];
}

/** The detail line under the title: the condition (R9), «Каждый 5-й визит в этом филиале — бесплатно». */
export function promotionDetail(promotion: BusinessPagePromotion, t: Translate): string | null {
    return promotionCondition(promotion, t);
}

/** "Действует: 01.11.2026 — без ограничений", or null without dates. */
export function promotionPeriod(promotion: BusinessPagePromotion, t: Translate): string | null {
    if (!promotion.valid_from && !promotion.valid_to) return null;
    return t('parity.promotions.validPeriod', {
        from: formatPromotionDate(promotion.valid_from) ?? t('parity.promotions.validPeriod.from'),
        to: formatPromotionDate(promotion.valid_to) ?? t('parity.promotions.validPeriod.to'),
    });
}
