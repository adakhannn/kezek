'use client';

import { rankingBadgeTier, type RankingBadge } from '@shared-client/rankings';
import { publicReviewRating, reviewCountForm, type ReviewRatingFields } from '@shared-client/reviewRating';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';

type Translate = (key: string, fallback?: string) => string;
type Locale = 'ru' | 'ky' | 'en';

const MONTH_KEYS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'] as const;

/** «37 отзывов» in the viewer's language. */
export function reviewCountText(count: number, locale: Locale, t: Translate): string {
    const form = reviewCountForm(count, locale);
    const template = form === 'one'
        ? t('ratings.reviews.one', '{count} отзыв')
        : form === 'few' ? t('ratings.reviews.few', '{count} отзыва') : t('ratings.reviews.many', '{count} отзывов');
    return template.replace('{count}', String(count));
}

/** «ноябрь 2026» / «2026 год» for a ranking period. */
export function rankingPeriodText(kind: 'month' | 'year', start: string, locale: Locale, t: Translate): string {
    const year = start.slice(0, 4);
    if (kind === 'year') return t('ratings.period.year', '{year}').replace('{year}', year);
    const monthIndex = Number(start.slice(5, 7)) - 1;
    const name = t(`monthPicker.months.${MONTH_KEYS[monthIndex] ?? 'january'}`, '');
    const month = locale === 'en' ? name : name.toLocaleLowerCase(locale === 'ky' ? 'ky' : 'ru');
    return t('ratings.period.month', '{month} {year}').replace('{month}', month).replace('{year}', year);
}

/** «Топ-3 барберов Оша · ноябрь 2026». */
export function rankingBadgeText(badge: RankingBadge, locale: Locale, t: Translate): string {
    return t(`ratings.badge.${rankingBadgeTier(badge.place)}`, '')
        .replace('{specialty}', t(`ratings.specialtyOf.${badge.specialty}`, badge.specialty))
        .replace('{city}', t(`ratings.cityOf.${badge.city}`, badge.city))
        .replace('{period}', rankingPeriodText(badge.period_kind, badge.period_start, locale, t));
}

type ReviewRatingProps = ReviewRatingFields & {
    /** `badge`: a framed chip for cards; `inline`: plain text in a line. */
    variant?: 'badge' | 'inline';
    /** Hide the review count («4.8 ★» only), for tight rows. */
    compact?: boolean;
    className?: string;
};

/**
 * The public rating (docs/RATINGS_V2.md §1): «4.8 ★ · 37 отзывов» from three reviews on, «Новый» before.
 * Never the internal work index.
 */
export function ReviewRating({ review_avg, review_count, variant = 'badge', compact = false, className = '' }: ReviewRatingProps) {
    const { t, locale } = useLanguage();
    const rating = publicReviewRating({ review_avg, review_count });
    const frame = variant === 'badge'
        ? 'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs '
        : 'inline-flex items-center gap-1 text-xs ';

    if (rating.kind === 'new') {
        return (
            <span
                className={frame + (variant === 'badge' ? 'border-gray-200 bg-gray-50 text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 ' : 'text-gray-500 dark:text-gray-400 ') + className}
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
            className={frame + (variant === 'badge' ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200 ' : 'text-gray-700 dark:text-gray-200 ') + className}
            aria-label={t('ratings.a11y.rated', 'Оценка {value} из 5, {reviews}').replace('{value}', rating.label).replace('{reviews}', reviews)}
            data-testid="review-rating"
        >
            <span className="font-semibold">{rating.label}</span>
            <span aria-hidden="true" className="text-amber-500">★</span>
            {!compact && <span aria-hidden="true" className="text-gray-500 dark:text-gray-400">· {reviews}</span>}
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
            className={'inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-200 ' + className}
            data-testid="ranking-badge"
        >
            <span aria-hidden="true">🏆</span>
            {text}
        </span>
    );
}
