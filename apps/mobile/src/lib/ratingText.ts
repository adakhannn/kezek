import { format } from 'date-fns';
import { enUS, ru } from 'date-fns/locale';
import { rankingBadgeTier, type RankingBadge, type RankingCity, type RankingPeriodKind, type SpecialtySlug } from '@shared-client/rankings';

import { translatePlural, type Translate } from '../i18n';
import { kyMonthName } from '../i18n/kyDate';

/**
 * Texts of the review rating and the master rankings (docs/RATINGS_V2.md), the app's copy of the
 * website's lib/rankings/rankingText.ts with the same dictionary keys.
 */

/** «37 отзывов» in the app language. */
export function reviewCountText(t: Translate, count: number): string {
    return translatePlural(t, 'ratings.reviews', count);
}

export function specialtyName(t: Translate, specialty: SpecialtySlug): string {
    return t(`ratings.specialty.${specialty}`);
}

export function cityName(t: Translate, city: RankingCity): string {
    return t(`ratings.city.${city}`);
}

/** «ноябрь 2026» / «November 2026» / «2026-ж. ноябрь» for a month, «2026 год» for a year. */
export function rankingPeriodText(t: Translate, kind: RankingPeriodKind, start: string): string {
    const year = start.slice(0, 4);
    if (kind === 'year') return t('ratings.period.year', { year });
    const month = Math.min(12, Math.max(1, Number(start.slice(5, 7)) || 1));
    let name: string;
    if (t.locale === 'ky') {
        name = kyMonthName(month);
    } else {
        name = format(new Date(2026, month - 1, 15, 12), 'LLLL', { locale: t.locale === 'en' ? enUS : ru });
    }
    return t('ratings.period.month', { month: name, year });
}

type PlaceFields = { place: number; period_kind: RankingPeriodKind; period_start: string; city: RankingCity; specialty: SpecialtySlug };

/** «2 место · Барбер · Ош · ноябрь 2026» (the master's places). */
export function rankingPlaceLine(t: Translate, place: PlaceFields): string {
    return t('ratings.staff.placeLine', {
        place: place.place,
        specialty: specialtyName(t, place.specialty),
        city: cityName(t, place.city),
        period: rankingPeriodText(t, place.period_kind, place.period_start),
    });
}

/** «Айгуль: 2 место · Барбер · Ош · ноябрь 2026» (the owner's block). */
export function ownerRankingLine(t: Translate, place: PlaceFields & { full_name?: string }): string {
    return t('ratings.owner.line', {
        name: place.full_name ?? '',
        place: place.place,
        specialty: specialtyName(t, place.specialty),
        city: cityName(t, place.city),
        period: rankingPeriodText(t, place.period_kind, place.period_start),
    });
}

/** «Топ-3 барберов Оша · ноябрь 2026». */
export function rankingBadgeText(t: Translate, badge: RankingBadge): string {
    return t(`ratings.badge.${rankingBadgeTier(badge.place)}`, {
        specialty: t(`ratings.specialtyOf.${badge.specialty}`),
        city: t(`ratings.cityOf.${badge.city}`),
        period: rankingPeriodText(t, badge.period_kind, badge.period_start),
    });
}
