/**
 * Promotions («акции», fix pack R9–R11): the condition of each promotion type, the honest booking
 * confirmation block, the owner's change warning and the discount labels. The website keeps the same
 * keys and texts (promotion.*); the parity test in __tests__/i18n checks both sides.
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
