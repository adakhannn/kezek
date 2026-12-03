import { rankingBadgeTier, type RankingBadge } from '@shared-client/rankings';
import { reviewCountForm } from '@shared-client/reviewRating';

/** Texts of the review rating and the master rankings (docs/RATINGS_V2.md), shared by server and client components. */

export type Translate = (key: string, fallback?: string) => string;
export type RatingLocale = 'ru' | 'ky' | 'en';

const MONTH_KEYS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'] as const;

/** «37 отзывов» in the viewer's language. */
export function reviewCountText(count: number, locale: RatingLocale, t: Translate): string {
    const form = reviewCountForm(count, locale);
    const template = form === 'one'
        ? t('ratings.reviews.one', '{count} отзыв')
        : form === 'few' ? t('ratings.reviews.few', '{count} отзыва') : t('ratings.reviews.many', '{count} отзывов');
    return template.replace('{count}', String(count));
}

/** «ноябрь 2026» / «2026 год» for a ranking period. */
export function rankingPeriodText(kind: 'month' | 'year', start: string, locale: RatingLocale, t: Translate): string {
    const year = start.slice(0, 4);
    if (kind === 'year') return t('ratings.period.year', '{year}').replace('{year}', year);
    const monthIndex = Number(start.slice(5, 7)) - 1;
    const name = t(`monthPicker.months.${MONTH_KEYS[monthIndex] ?? 'january'}`, '');
    const month = locale === 'en' ? name : name.toLocaleLowerCase(locale === 'ky' ? 'ky' : 'ru');
    return t('ratings.period.month', '{month} {year}').replace('{month}', month).replace('{year}', year);
}

/** «Топ-3 барберов Оша · ноябрь 2026». */
export function rankingBadgeText(badge: RankingBadge, locale: RatingLocale, t: Translate): string {
    return t(`ratings.badge.${rankingBadgeTier(badge.place)}`, '')
        .replace('{specialty}', t(`ratings.specialtyOf.${badge.specialty}`, badge.specialty))
        .replace('{city}', t(`ratings.cityOf.${badge.city}`, badge.city))
        .replace('{period}', rankingPeriodText(badge.period_kind, badge.period_start, locale, t));
}
