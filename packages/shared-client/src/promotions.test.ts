import {
    SUPPORTED_PROMOTION_TYPES,
    businessLocalDate,
    formatPromotionCondition,
    isClientVisiblePromotion,
    isPromotionValidOnDay,
    isSupportedPromotionType,
    promotionDiscountPercent,
    promotionVisitCount,
    validatePromotionTypeParams,
} from './promotions';

const templates = {
    freeAfterN: 'Каждый {n}-й визит в этом филиале — бесплатно',
    firstVisit: 'Скидка {percent}% на первый визит в салон',
};

describe('promotions', () => {
    it('supports only the two working types (R1)', () => {
        expect(SUPPORTED_PROMOTION_TYPES).toEqual(['free_after_n_visits', 'first_visit_discount']);
        for (const hidden of ['birthday_discount', 'referral_free', 'referral_discount_50', '', null, 5]) {
            expect(isSupportedPromotionType(hidden)).toBe(false);
            expect(validatePromotionTypeParams(hidden, { discount_percent: 10, visit_count: 5 })).toBe('promotion_type_unavailable');
        }
    });

    it('requires an integer N from 2 to 1000 (R2)', () => {
        expect(promotionVisitCount({ visit_count: 2 })).toBe(2);
        expect(promotionVisitCount({ visit_count: 1000 })).toBe(1000);
        for (const bad of [1, 0, -3, 2.5, 1001, 99999999999, '5', null, undefined, Number.NaN]) {
            expect(promotionVisitCount({ visit_count: bad })).toBeNull();
        }
        expect(promotionVisitCount(null)).toBeNull();
        expect(validatePromotionTypeParams('free_after_n_visits', { visit_count: 2.5 })).toBe('visit_count_invalid');
        expect(validatePromotionTypeParams('free_after_n_visits', {})).toBe('visit_count_invalid');
        expect(validatePromotionTypeParams('free_after_n_visits', { visit_count: 7 })).toBeNull();
    });

    it('requires an integer percent from 1 to 100, no silent default (R2)', () => {
        expect(promotionDiscountPercent({ discount_percent: 1 })).toBe(1);
        expect(promotionDiscountPercent({ discount_percent: 100 })).toBe(100);
        for (const bad of [0, 101, 12.5, '20', null]) {
            expect(promotionDiscountPercent({ discount_percent: bad })).toBeNull();
        }
        expect(validatePromotionTypeParams('first_visit_discount', {})).toBe('discount_percent_invalid');
        expect(validatePromotionTypeParams('first_visit_discount', { discount_percent: 15 })).toBeNull();
    });

    it('formats the condition, never a bare discount (R9)', () => {
        expect(formatPromotionCondition({ promotion_type: 'free_after_n_visits', params: { visit_count: 5 } }, templates))
            .toBe('Каждый 5-й визит в этом филиале — бесплатно');
        expect(formatPromotionCondition({ promotion_type: 'first_visit_discount', params: { discount_percent: 20 } }, templates))
            .toBe('Скидка 20% на первый визит в салон');
        expect(formatPromotionCondition({ promotion_type: 'birthday_discount', params: { discount_percent: 20 } }, templates)).toBeNull();
        expect(formatPromotionCondition({ promotion_type: 'free_after_n_visits', params: { visit_count: 2.5 } }, templates)).toBeNull();
        expect(isClientVisiblePromotion({ promotion_type: 'referral_free', params: {} })).toBe(false);
        expect(isClientVisiblePromotion({ promotion_type: 'first_visit_discount', params: { discount_percent: 10 } })).toBe(true);
    });

    it('checks validity on the business-local day (R6)', () => {
        const promo = { valid_from: '2026-12-10', valid_to: '2026-12-20' };
        expect(isPromotionValidOnDay(promo, '2026-12-09')).toBe(false);
        expect(isPromotionValidOnDay(promo, '2026-12-10')).toBe(true);
        expect(isPromotionValidOnDay(promo, '2026-12-20')).toBe(true);
        expect(isPromotionValidOnDay(promo, '2026-12-21')).toBe(false);
        expect(isPromotionValidOnDay({}, '2026-12-21')).toBe(true);
        // 20:00 UTC on the 9th is already the 10th in Bishkek (UTC+6).
        expect(businessLocalDate('Asia/Bishkek', new Date('2026-12-09T20:00:00Z'))).toBe('2026-12-10');
        expect(businessLocalDate(null, new Date('2026-12-09T17:00:00Z'))).toBe('2026-12-09');
        expect(businessLocalDate('Not/AZone', new Date('2026-12-09T20:00:00Z'))).toBe('2026-12-10');
    });
});
