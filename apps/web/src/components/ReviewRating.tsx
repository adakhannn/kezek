'use client';

import type { RankingBadge } from '@shared-client/rankings';
import { publicReviewRating, type ReviewRatingFields } from '@shared-client/reviewRating';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { rankingBadgeText, reviewCountText } from '@/lib/rankings/rankingText';

type ReviewRatingProps = ReviewRatingFields & {
    /** `badge`: a framed chip for cards; `inline`: plain text in a line. */
    variant?: 'badge' | 'inline';
    /** Hide the review count («4.8 ★» only), for tight rows. */
    compact?: boolean;
    /** Render nothing before the third review: in lists where every row would say «Новый» (booking flow). */
    hideWhenNew?: boolean;
    className?: string;
};

/**
 * The public rating (docs/RATINGS_V2.md §1): «4.8 ★ · 37 отзывов» from three reviews on, «Новый» before.
 * Never the internal work index.
 */
export function ReviewRating({ review_avg, review_count, variant = 'badge', compact = false, hideWhenNew = false, className = '' }: ReviewRatingProps) {
    const { t, locale } = useLanguage();
    const rating = publicReviewRating({ review_avg, review_count });
    const frame = variant === 'badge'
        ? 'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs '
        : 'inline-flex items-center gap-1 text-xs ';

    if (rating.kind === 'new') {
        if (hideWhenNew) return null;
        return (
            <span
                className={frame + (variant === 'badge' ? 'border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-secondary)] ' : 'text-[var(--text-secondary)] ') + className}
                title={t('ratings.a11y.new', 'Новый: пока меньше трёх отзывов')}
                data-testid="review-rating-new"
            >
                {t('ratings.new', 'Новый')}
            </span>
        );
    }

    const reviews = reviewCountText(rating.count, locale, t);
    return (
        <span
            className={frame + (variant === 'badge' ? 'border-transparent bg-[var(--status-warning-soft)] text-[var(--text-primary)] ' : 'text-[var(--text-primary)] ') + className}
            aria-label={t('ratings.a11y.rated', 'Оценка {value} из 5, {reviews}').replace('{value}', rating.label).replace('{reviews}', reviews)}
            data-testid="review-rating"
        >
            <span className="font-semibold">{rating.label}</span>
            <span aria-hidden="true" className="text-[var(--text-primary)]">★</span>
            {!compact && <span aria-hidden="true" className="text-[var(--text-secondary)]">· {reviews}</span>}
        </span>
    );
}

/** The master's ranking badge: «🏆 Топ-3 барберов Оша · ноябрь 2026». Nothing without a badge. */
export function RankingBadgeChip({ badge, className = '' }: { badge: RankingBadge | null | undefined; className?: string }) {
    const { t, locale } = useLanguage();
    if (!badge) return null;
    const text = rankingBadgeText(badge, locale, t);
    return (
        <span
            className={'inline-flex items-center gap-1 rounded-full bg-[var(--surface-raised)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)]' + className}
            data-testid="ranking-badge"
        >
            <span aria-hidden="true">🏆</span>
            {text}
        </span>
    );
}
