import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { publicReviewRating, type ReviewRatingFields } from '@shared-client/reviewRating';

import { colors } from '../../constants/colors';
import { radii, space } from '../../constants/theme';
import { useLanguage, type Translate } from '../../i18n';
import { reviewCountText } from '../../lib/ratingText';

type RatingBadgeProps = ReviewRatingFields & {
    size?: 'small' | 'medium';
    /** «4.8 ★» without the review count, for tight rows. */
    compact?: boolean;
    /** Render nothing before the third review: in lists where every row would say «Новый» (booking flow). */
    hideWhenNew?: boolean;
    /**
     * Read by screen readers on its own. Off by default: a card or row usually reads its own label
     * that already contains reviewRatingA11yLabel().
     */
    accessible?: boolean;
};

/** «Оценка 4.8 из 5, 37 отзывов» or «Новый: пока меньше трёх отзывов». */
export function reviewRatingA11yLabel(t: Translate, fields: ReviewRatingFields | null | undefined): string {
    const rating = publicReviewRating(fields);
    if (rating.kind === 'new') return t('ratings.a11y.new');
    return t('ratings.a11y.rated', { value: rating.label, reviews: reviewCountText(t, rating.count) });
}

/**
 * The public rating (docs/RATINGS_V2.md §1), as the website's ReviewRating: «4.8 ★ · 37 отзывов» from
 * three reviews on, «Новый» before. Never the internal work index (rating_score).
 */
export default function RatingBadge({ review_avg, review_count, size = 'medium', compact = false, hideWhenNew = false, accessible = false }: RatingBadgeProps) {
    const { t } = useLanguage();
    const rating = publicReviewRating({ review_avg, review_count });
    const fontSize = size === 'small' ? 12 : 14;
    const padding = size === 'small' ? 4 : 6;
    const a11y = accessible
        ? { accessible: true, accessibilityLabel: reviewRatingA11yLabel(t, { review_avg, review_count }) }
        : { accessible: false, importantForAccessibility: 'no-hide-descendants' as const };

    if (rating.kind === 'new') {
        if (hideWhenNew) return null;
        return (
            <View
                style={[styles.container, styles.containerNew, { paddingHorizontal: padding, paddingVertical: padding / 2 }]}
                testID="review-rating-new"
                {...a11y}
            >
                <Text style={[styles.newText, { fontSize }]}>{t('ratings.new')}</Text>
            </View>
        );
    }

    return (
        <View
            style={[styles.container, styles.containerRated, { paddingHorizontal: padding, paddingVertical: padding / 2 }]}
            testID="review-rating"
            {...a11y}
        >
            <Text style={[styles.value, { fontSize }]}>{rating.label}</Text>
            <Ionicons name="star" size={fontSize} color={colors.tone.warning.fg} accessible={false} importantForAccessibility="no" />
            {compact ? null : (
                <Text style={[styles.count, { fontSize }]}>· {reviewCountText(t, rating.count)}</Text>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: space.xs,
        borderRadius: radii.sm,
        borderWidth: 1,
    },
    containerRated: {
        backgroundColor: colors.tone.warning.bg,
        borderColor: colors.tone.warning.border,
    },
    containerNew: {
        backgroundColor: colors.tone.neutral.bg,
        borderColor: colors.tone.neutral.border,
    },
    value: {
        fontWeight: '600',
        color: colors.tone.warning.fg,
    },
    count: {
        fontWeight: '500',
        color: colors.text.secondary,
    },
    newText: {
        fontWeight: '500',
        color: colors.tone.neutral.fg,
    },
});
