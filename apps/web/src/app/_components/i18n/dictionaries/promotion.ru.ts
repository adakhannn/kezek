/**
 * Promotions («акции», fix pack R9–R11): conditions, the booking confirmation block, the owner's change warning and the
 * discount labels. The same keys and texts as the app's apps/mobile/src/i18n/dictionaries/promotion.* (the app is the
 * source); apps/mobile/src/__tests__/i18n/promotionDictionaries.test.ts keeps them equal.
 */
export const promotionRu = {
    'promotion.condition.freeAfterN': 'Каждый {n}-й визит в этом филиале — бесплатно',
    'promotion.condition.firstVisit': 'Скидка {percent}% на первый визит в салон',
    'promotion.confirm.title': 'Акции филиала',
    'promotion.confirm.note': 'Скидка учитывается при оплате визита, если выполнены условия. Действует одна акция на визит, только для клиентов с аккаунтом. Оплаченный пакет визитов или более выгодная скидка по карте применяется вместо акции.',
    'promotion.confirm.guest': 'Войдите, чтобы получить скидку по акции',
    'promotion.typeUnavailable': 'Этот тип акции пока недоступен',
    'promotion.changeWarning': 'Изменение коснётся будущих визитов; уже оплаченные визиты не меняются.',
    'promotion.discount.card': 'Скидка по карте',
    'promotion.discount.promotion': 'Скидка по акции',
};
