'use client';

import { publicReviewRating } from '@shared-client/reviewRating';
import Link from 'next/link';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { EmptyState } from '@/components/ui/EmptyState';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { formatStaffName } from '@/lib/i18nHelpers';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

type Biz = { id: string; slug: string; name: string; address: string; phones: string[]; review_avg: number | null; review_count: number };
type Branch = { id: string; name: string; address?: string | null; review_avg: number | null; review_count: number };
type Promotion = {
    id: string;
    branch_id: string;
    promotion_type: string;
    title_ru: string | null;
    title_ky?: string | null;
    title_en?: string | null;
    description_ru?: string | null;
    description_ky?: string | null;
    description_en?: string | null;
    params: Record<string, unknown>;
    valid_from?: string | null;
    valid_to?: string | null;
    branches?: { name: string };
};

type Data = {
    biz: Biz;
    branches: Branch[];
    promotions: Promotion[];
};

export default function PromotionsPageClient({ data }: { data: Data }) {
    const { biz, branches, promotions } = data;
    const { t, locale } = useLanguage();

    const formatBranchName = (name: string): string => {
        return formatStaffName(name, locale);
    };

    const getPromotionTitle = (promo: Promotion): string => {
        if (locale === 'ky' && promo.title_ky) return promo.title_ky;
        if (locale === 'en' && promo.title_en) return promo.title_en;
        return promo.title_ru || '';
    };

    const getPromotionDescription = (promo: Promotion): string => {
        if (locale === 'ky' && promo.description_ky) return promo.description_ky;
        if (locale === 'en' && promo.description_en) return promo.description_en;
        return promo.description_ru || '';
    };

    const getPromotionDisplayText = (promo: Promotion): string => {
        const params = promo.params || {};
        let text = getPromotionTitle(promo);

        if (!text) {
            // Генерируем текст на основе типа акции
            if (promo.promotion_type === 'free_after_n_visits' && params.visit_count) {
                text = t('promotions.types.freeAfterNVisits', 'Каждая {n}-я услуга бесплатно').replace('{n}', String(params.visit_count));
            } else if (promo.promotion_type === 'referral_free') {
                text = t('promotions.types.referralFree', 'Приведите друга — получите услугу бесплатно');
            } else if (promo.promotion_type === 'referral_discount_50') {
                text = t('promotions.types.referralDiscount50', 'Приведите друга — получите скидку 50%');
            } else if (promo.promotion_type === 'first_visit_discount' && params.discount_percent) {
                text = t('promotions.types.firstVisitDiscount', 'Скидка {percent}% на первый визит').replace('{percent}', String(params.discount_percent));
            } else if (promo.promotion_type === 'birthday_discount' && params.discount_percent) {
                text = t('promotions.types.birthdayDiscount', 'Скидка {percent}% в день рождения').replace('{percent}', String(params.discount_percent));
            }
        }

        return text;
    };

    const formatDate = (value: string) => formatLocalizedDate(new Date(value), locale, { day: 'numeric', month: 'long' });
    const period = (promo: Promotion): string | null => {
        if (promo.valid_to) return t('business.promotions.until', 'до {date}').replace('{date}', formatDate(promo.valid_to));
        return null;
    };
    const benefit = (promo: Promotion): string | null => {
        const params = promo.params || {};
        if (promo.promotion_type === 'free_after_n_visits' && typeof params.visit_count === 'number') {
            return t('promotions.details.freeAfterN', 'Каждая {n}-я услуга бесплатно').replace('{n}', String(params.visit_count));
        }
        if (typeof params.discount_percent === 'number') {
            return `−${params.discount_percent}%`;
        }
        return null;
    };
    const multipleBranches = branches.length > 1;
    const rating = publicReviewRating(biz);
    // «Выбрать услуги» (direction §5.10, M6): the salon page's services, where the client picks what to book.
    const servicesHref = `/b/${encodeURIComponent(biz.slug)}#services`;
    const chooseServices = t('business.promotions.chooseServices', 'Выбрать услуги');

    return (
        <div className="pb-28 lg:pb-12">
            <div className="mx-auto w-full max-w-[44rem] space-y-6 px-4 pt-6 sm:px-6 sm:pt-10">
                <header className="space-y-1">
                    <h1 className="kz-type-title text-[var(--text-primary)]">
                        {t('business.info.promotions', 'Акции')}
                    </h1>
                    <p className="kz-type-body text-[var(--text-secondary)]">
                        <Link href={`/b/${biz.slug}`} className="font-semibold text-[var(--text-primary)] hover:underline">{biz.name}</Link>
                        {rating.kind === 'rated' ? (
                            <span className="kz-tabular"> · <span className="font-medium text-[var(--text-primary)]"><span aria-hidden="true">★ </span>{rating.label}</span></span>
                        ) : null}
                    </p>
                </header>

                {promotions.length === 0 ? (
                    <EmptyState
                        title={t('business.promotions.emptyTitle', 'Сейчас акций нет')}
                        description={t('business.promotions.emptyText', 'Загляните позже или запишитесь по обычной цене.')}
                        action={
                            <Link href={servicesHref} className={buttonStyles({ variant: 'primary' })}>
                                {chooseServices}
                            </Link>
                        }
                    />
                ) : (
                    <ul className="space-y-2">
                        {promotions.map((promo) => {
                            const branch = branches.find((b) => b.id === promo.branch_id);
                            const title = getPromotionDisplayText(promo);
                            const promoBenefit = benefit(promo);
                            const description = getPromotionDescription(promo);
                            const until = period(promo);
                            return (
                                <li key={promo.id} className="flex items-start gap-3 rounded-[var(--radius-card)] bg-[var(--surface-card)] p-3" data-testid="promotion-card">
                                    {/* One tag icon for every type (M6 #7) on a 40 promo-soft square, radius 8. */}
                                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-chip)] bg-[var(--promo-bg)] text-[var(--promo-fg)]" aria-hidden="true" data-testid="promotion-tag-icon">
                                        <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                                            <path d="M3 12.2V4.5A1.5 1.5 0 0 1 4.5 3h7.7a1.5 1.5 0 0 1 1.06.44l7.3 7.3a1.5 1.5 0 0 1 0 2.12l-7.7 7.7a1.5 1.5 0 0 1-2.12 0l-7.3-7.3A1.5 1.5 0 0 1 3 12.2Z" />
                                            <circle cx="7.5" cy="7.5" r="1.5" />
                                        </svg>
                                    </span>
                                    <div className="min-w-0 space-y-0.5">
                                        <h2 className="kz-type-headline text-[var(--text-primary)]">{title}</h2>
                                        {promoBenefit && promoBenefit !== title ? (
                                            <p className="kz-type-callout kz-tabular text-[var(--promo-fg)]">{promoBenefit}</p>
                                        ) : null}
                                        {description ? <p className="kz-type-caption text-[var(--text-secondary)]">{description}</p> : null}
                                        {multipleBranches && branch ? (
                                            <p className="kz-type-caption text-[var(--text-secondary)]">{formatBranchName(branch.name)}</p>
                                        ) : null}
                                        {until ? <p className="kz-type-caption text-[var(--text-muted)]">{until}</p> : null}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}

                {promotions.length > 0 ? (
                    <div className="hidden lg:block">
                        <Link href={servicesHref} className={buttonStyles({ variant: 'primary', size: 'lg' })}>
                            {chooseServices}
                        </Link>
                    </div>
                ) : null}
            </div>

            {promotions.length > 0 ? (
                <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 lg:hidden">
                    <Link href={servicesHref} className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })}>
                        {chooseServices}
                    </Link>
                </div>
            ) : null}
        </div>
    );
}
