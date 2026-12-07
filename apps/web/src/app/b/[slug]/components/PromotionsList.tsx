'use client';

import type { Promotion } from '../types';

type PromotionsListProps = {
    promotions: Promotion[];
    t: (key: string, fallback?: string) => string;
};

/** The branch's active promotions inside the booking flow, in the warm promo tone (client design §2.2). */
export function PromotionsList({ promotions, t }: PromotionsListProps) {
    if (promotions.length === 0) return null;

    return (
        <section className="rounded-[var(--radius-card)] bg-[var(--promo-bg)] px-4 py-3" aria-label={t('booking.promotions.branchTitle', 'Акции в этом филиале')}>
            <h3 className="text-[13px] font-semibold leading-[18px] text-[var(--promo-fg)]">
                {t('booking.promotions.branchTitle', 'Акции в этом филиале')}
            </h3>
            <ul className="mt-1.5 space-y-1">
                {promotions.map((promotion) => {
                    const params = promotion.params || {};
                    let description = promotion.title_ru || '';

                    if (promotion.promotion_type === 'free_after_n_visits' && params.visit_count) {
                        description = t('booking.promotions.freeAfterN', 'Каждая {n}-я услуга бесплатно').replace('{n}', String(params.visit_count));
                    } else if ((promotion.promotion_type === 'birthday_discount' || promotion.promotion_type === 'first_visit_discount' || promotion.promotion_type === 'referral_discount_50') && params.discount_percent) {
                        description = t('booking.promotions.discountPercent', 'Скидка {percent}%').replace('{percent}', String(params.discount_percent));
                    }

                    return (
                        <li key={promotion.id} className="text-sm leading-5 text-[var(--text-primary)]">
                            {description}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
