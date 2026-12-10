// Promotions fix pack R9–R11: the same keys and texts as the app's promotion.ky.ts (a test keeps them equal).
import type { promotionRu } from './promotion.ru';

export const promotionKy: Record<keyof typeof promotionRu, string> = {
    'promotion.condition.freeAfterN': 'Бул филиалдагы ар бир {n}-келүү — акысыз',
    'promotion.condition.firstVisit': 'Салонго биринчи келүүгө {percent}% арзандатуу',
    'promotion.confirm.title': 'Филиалдын акциялары',
    'promotion.confirm.note': 'Арзандатуу визит төлөнгөндө, шарттар аткарылса эсептелет. Бир визитке бир гана акция колдонулат, аккаунту бар кардарлар үчүн гана. Төлөнгөн визит пакети же карта боюнча чоңураак арзандатуу акциянын ордуна колдонулат.',
    'promotion.confirm.guest': 'Акция боюнча арзандатуу алуу үчүн кириңиз',
    'promotion.typeUnavailable': 'Акциянын бул түрү азырынча жеткиликсиз',
    'promotion.changeWarning': 'Өзгөртүү келечектеги визиттерге гана тиешелүү; төлөнгөн визиттер өзгөрбөйт.',
    'promotion.discount.card': 'Карта боюнча арзандатуу',
    'promotion.discount.promotion': 'Акция боюнча арзандатуу',
};
