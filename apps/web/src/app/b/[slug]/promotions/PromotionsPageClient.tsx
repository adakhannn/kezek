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

    return (
        <div className="pb-28 lg:pb-12">
            <div className="mx-auto w-full max-w-[44rem] space-y-6 px-4 pt-6 sm:px-6 sm:pt-10">
                <header className="space-y-1">
                    <h1 className="text-[1.375rem] font-bold leading-7 tracking-[-0.01em] text-[var(--text-primary)] sm:text-[1.75rem] sm:leading-9">
                        {t('business.info.promotions', 'Акции')}
                    </h1>
                    <p className="text-[15px] text-[var(--text-secondary)]">
                        <Link href={`/b/${biz.slug}`} className="font-semibold text-[var(--text-primary)] hover:underline">{biz.name}</Link>
                        {rating.kind === 'rated' ? (
                            <span className="kz-tabular"> · <span aria-hidden="true" className="text-[var(--status-warning)]">★ </span>{rating.label}</span>
                        ) : null}
                    </p>
                </header>

                {promotions.length === 0 ? (
                    <EmptyState
                        title={t('business.promotions.emptyTitle', 'Сейчас акций нет')}
                        description={t('business.promotions.emptyText', 'Загляните позже или запишитесь по обычной цене.')}
                        action={
                            <Link href={`/b/${biz.slug}/booking`} className={buttonStyles({ variant: 'primary' })}>
                                {t('business.info.bookButton', 'Записаться')}
                            </Link>
                        }
                    />
                ) : (
                    <ul className="space-y-3">
                        {promotions.map((promo) => {
                            const branch = branches.find((b) => b.id === promo.branch_id);
                            const title = getPromotionDisplayText(promo);
                            const promoBenefit = benefit(promo);
                            const description = getPromotionDescription(promo);
                            const until = period(promo);
                            return (
                                <li key={promo.id} className="flex items-start gap-3 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
                                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-[var(--promo-bg)] text-[var(--promo-fg)]" aria-hidden="true">
                                        <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 12v8H4v-8M2 7h20v5H2zM12 20V7M12 7H8.5a2.5 2.5 0 110-5C11 2 12 7 12 7zM12 7h3.5a2.5 2.5 0 100-5C13 2 12 7 12 7z" />
                                        </svg>
                                    </span>
                                    <div className="min-w-0 space-y-1">
                                        <h2 className="text-[1.0625rem] font-semibold leading-[1.375rem] text-[var(--text-primary)]">{title}</h2>
                                        {promoBenefit && promoBenefit !== title ? (
                                            <p className="kz-tabular text-[15px] font-semibold text-[var(--promo-fg)]">{promoBenefit}</p>
                                        ) : null}
                                        {description ? <p className="text-[15px] leading-[22px] text-[var(--text-secondary)]">{description}</p> : null}
                                        {multipleBranches && branch ? (
                                            <p className="text-[13px] leading-[18px] text-[var(--text-secondary)]">{formatBranchName(branch.name)}</p>
                                        ) : null}
                                        {until ? <p className="text-[13px] leading-[18px] text-[var(--text-muted)]">{until}</p> : null}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}

                {promotions.length > 0 ? (
                    <div className="hidden lg:block">
                        <Link href={`/b/${biz.slug}/booking`} className={buttonStyles({ variant: 'primary', size: 'lg' })}>
                            {t('business.info.bookButton', 'Записаться')}
                        </Link>
                    </div>
                ) : null}
            </div>

            {promotions.length > 0 ? (
                <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border-subtle)] bg-[var(--surface-page)] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[var(--shadow-lg)] lg:hidden">
                    <Link href={`/b/${biz.slug}/booking`} className={buttonStyles({ variant: 'primary', size: 'lg', fullWidth: true })}>
                        {t('business.info.bookButton', 'Записаться')}
                    </Link>
                </div>
            ) : null}
        </div>
    );
}
