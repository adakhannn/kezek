import { publicReviewRating, type ReviewRatingFields } from '@shared-client/reviewRating';
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';

import { colors } from '../../constants/colors';
import { tabular, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { reviewCountText } from '../../lib/ratingText';

/**
 * The public rating as one quiet text line (client design: no pill): «★ 4.8 · 23 отзыва» from
 * three reviews on, otherwise `newLabel` («Новый салон») in tertiary, or nothing when it is omitted
 * (a master without reviews shows no rating). Screen readers get the same text.
 */
export default function SalonRating({ review_avg, review_count, newLabel, style, testID }: ReviewRatingFields & {
    newLabel?: string;
    style?: StyleProp<TextStyle>;
    testID?: string;
}) {
    const { t } = useLanguage();
    const rating = publicReviewRating({ review_avg, review_count });
    if (rating.kind === 'new') {
        if (!newLabel) return null;
        return <Text style={[styles.new, style]} testID={testID ?? 'salon-rating-new'}>{newLabel}</Text>;
    }
    return (
        <Text style={[styles.rated, style]} testID={testID ?? 'salon-rating'}>
            {t('discovery.business.ratingLine', { value: rating.label, reviews: reviewCountText(t, rating.count) })}
        </Text>
    );
}

const styles = StyleSheet.create({
    rated: { ...typeScale.caption, ...tabular, color: colors.text.secondary },
    new: { ...typeScale.caption, color: colors.text.tertiary },
});
