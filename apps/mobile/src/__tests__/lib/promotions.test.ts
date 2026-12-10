import { createTranslate } from '../../i18n/translate';
import {
    businessToday,
    isPromotionShownToClients,
    promotionCondition,
    promotionsShownToClients,
    promotionSummary,
} from '../../lib/promotions';

const ru = createTranslate('ru');
const ky = createTranslate('ky');
const en = createTranslate('en');

describe('promotion conditions (fix pack R9)', () => {
    test('each supported type with its condition, in three languages', () => {
        const nth = { promotion_type: 'free_after_n_visits', params: { visit_count: 7 } };
        expect(promotionCondition(nth, ru)).toBe('Каждый 7-й визит в этом филиале — бесплатно');
        expect(promotionCondition(nth, ky)).toBe('Бул филиалдагы ар бир 7-келүү — акысыз');
        expect(promotionCondition(nth, en)).toBe('Every visit number 7 at this branch is free');
        const first = { promotion_type: 'first_visit_discount', params: { discount_percent: 20 } };
        expect(promotionCondition(first, ru)).toBe('Скидка 20% на первый визит в салон');
        expect(promotionCondition(first, ky)).toBe('Салонго биринчи келүүгө 20% арзандатуу');
        expect(promotionCondition(first, en)).toBe('20% off your first visit to the salon');
    });

    test('hidden types and broken params have no condition (R1, R2)', () => {
        expect(promotionCondition({ promotion_type: 'birthday_discount', params: { discount_percent: 20 } }, ru)).toBeNull();
        expect(promotionCondition({ promotion_type: 'referral_free', params: {} }, ru)).toBeNull();
        expect(promotionCondition({ promotion_type: 'free_after_n_visits', params: { visit_count: 1 } }, ru)).toBeNull();
        expect(promotionCondition({ promotion_type: 'free_after_n_visits', params: { visit_count: 2.5 } }, ru)).toBeNull();
        expect(promotionCondition({ promotion_type: 'first_visit_discount', params: { discount_percent: 0 } }, ru)).toBeNull();
    });

    test('the summary line: the localized title with the condition, without repeating it', () => {
        const promo = { promotion_type: 'first_visit_discount', params: { discount_percent: 10 }, title_ru: 'Новым', title_en: 'Newcomers' };
        expect(promotionSummary(promo, ru)).toBe('Новым — Скидка 10% на первый визит в салон');
        expect(promotionSummary(promo, en)).toBe('Newcomers — 10% off your first visit to the salon');
        expect(promotionSummary({ ...promo, title_ru: 'Скидка 10% на первый визит в салон', title_en: null }, ru))
            .toBe('Скидка 10% на первый визит в салон');
        expect(promotionSummary({ ...promo, title_ru: null, title_en: null }, ru)).toBe('Скидка 10% на первый визит в салон');
    });
});

describe('what clients (and owners on client screens) see (R12, P3)', () => {
    const base = { promotion_type: 'first_visit_discount', params: { discount_percent: 10 } };

    test('only inside the validity dates on the business-local day', () => {
        expect(isPromotionShownToClients({ ...base, valid_from: null, valid_to: null }, '2026-12-10')).toBe(true);
        expect(isPromotionShownToClients({ ...base, valid_to: '2026-12-09' }, '2026-12-10')).toBe(false);
        expect(isPromotionShownToClients({ ...base, valid_to: '2026-12-10' }, '2026-12-10')).toBe(true);
        expect(isPromotionShownToClients({ ...base, valid_from: '2026-12-11' }, '2026-12-10')).toBe(false);
    });

    test('hidden types and broken params are never shown', () => {
        const rows = [
            { id: 'a', ...base },
            { id: 'b', promotion_type: 'birthday_discount', params: { discount_percent: 10 } },
            { id: 'c', promotion_type: 'free_after_n_visits', params: { visit_count: 0 } },
        ];
        expect(promotionsShownToClients(rows, '2026-12-10').map((row) => row.id)).toEqual(['a']);
    });

    test('today is the business day, not UTC', () => {
        // 20:30 UTC on the 9th is already the 10th in Bishkek (UTC+6).
        expect(businessToday('Asia/Bishkek', new Date('2026-12-09T20:30:00Z'))).toBe('2026-12-10');
        expect(businessToday(null, new Date('2026-12-09T17:00:00Z'))).toBe('2026-12-09');
    });
});
