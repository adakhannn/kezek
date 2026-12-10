// Promotions fix pack R9–R11: the same keys and texts as the app's promotion.en.ts (a test keeps them equal).
import type { promotionRu } from './promotion.ru';

export const promotionEn: Record<keyof typeof promotionRu, string> = {
    'promotion.condition.freeAfterN': 'Every visit number {n} at this branch is free',
    'promotion.condition.firstVisit': '{percent}% off your first visit to the salon',
    'promotion.confirm.title': 'Branch promotions',
    'promotion.confirm.note': 'The discount is applied when the visit is paid, if the conditions are met. One promotion per visit, for clients with an account only. A prepaid visit package, or a card discount that is larger, is used instead of the promotion.',
    'promotion.confirm.guest': 'Sign in to get the promotion discount',
    'promotion.typeUnavailable': 'This promotion type is not available yet',
    'promotion.changeWarning': 'Changes apply to future visits; visits already paid stay as they are.',
    'promotion.discount.card': 'Card discount',
    'promotion.discount.promotion': 'Promotion discount',
};
