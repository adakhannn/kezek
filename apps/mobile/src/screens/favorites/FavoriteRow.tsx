import { StyleSheet, Text, View } from 'react-native';
import { favoriteBookingTarget, type FavoriteItem } from '@shared-client/favorites';

import Button from '../../components/ui/Button';
import MotionPressable from '../../components/ui/MotionPressable';
import SalonThumb from '../../components/ui/SalonThumb';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { shortAddress } from '../../utils/address';
import { formatStaffName } from '../../utils/i18n';
import { FavoriteHeart } from './FavoriteHeart';

export type FavoriteActions = {
    onOpen: (item: FavoriteItem) => void;
    onBook: (target: { slug: string; branchId: string; name: string }) => void;
    onRemove: (item: FavoriteItem) => void;
};

/**
 * The branch line under the salon name: the branch name when it is not just the salon's name (a salon
 * with several branches names them), then the short address.
 */
export function favoritePlaceLine(item: FavoriteItem, locale: 'ru' | 'ky' | 'en'): string | null {
    const branchName = item.branch.name.trim();
    const showBranch = !!branchName && branchName.toLocaleLowerCase() !== item.business.name.trim().toLocaleLowerCase();
    return [showBranch ? formatStaffName(branchName, locale) : null, shortAddress(item.branch.address)].filter(Boolean).join(' · ') || null;
}

/**
 * One saved branch (favorites CONTRACT §5A): thumb, salon name, branch and address, «Записаться» and the
 * filled heart that removes it. A branch that no longer takes bookings is grey with «Больше не принимает
 * записи», without «Записаться»; removing still works.
 */
export function FavoriteRow({ item, actions, compact = false }: { item: FavoriteItem; actions: FavoriteActions; compact?: boolean }) {
    const { t, locale } = useLanguage();
    const target = favoriteBookingTarget(item);
    const place = favoritePlaceLine(item, locale);
    const name = item.business.name;
    return (
        <View
            style={[styles.row, compact ? styles.compact : null, item.bookable ? null : styles.dimmed]}
            testID={`favorite-item-${item.branchId}`}
        >
            <View style={styles.top}>
                <MotionPressable
                    onPress={() => actions.onOpen(item)}
                    scale="subtle"
                    style={styles.info}
                    accessibilityRole="button"
                    accessibilityLabel={[name, place, item.bookable ? null : t('favorites.unavailable')].filter(Boolean).join(', ')}
                    accessibilityHint={t('favorites.openSalon')}
                    testID={`favorite-open-${item.branchId}`}
                >
                    <SalonThumb size={48} name={name} coverUrl={item.business.coverUrl} logoUrl={item.business.logoUrl} />
                    <View style={styles.text}>
                        <Text style={styles.name} numberOfLines={2}>{name}</Text>
                        {place ? <Text style={styles.meta} numberOfLines={compact ? 1 : 2}>{place}</Text> : null}
                        {item.bookable ? null : (
                            <Text style={styles.unavailable} testID={`favorite-unavailable-${item.branchId}`}>{t('favorites.unavailable')}</Text>
                        )}
                    </View>
                </MotionPressable>
                <FavoriteHeart active name={name} onPress={() => actions.onRemove(item)} testID={`favorite-remove-${item.branchId}`} />
            </View>
            {target ? (
                <View style={styles.book}>
                    <Button
                        title={t('favorites.book')}
                        onPress={() => actions.onBook({ ...target, name })}
                        size="sm"
                        variant="outline"
                        fullWidth={compact}
                        accessibilityLabel={t('favorites.bookA11y', { name })}
                        testID={`favorite-book-${item.branchId}`}
                    />
                </View>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    row: { padding: space.md, gap: space.sm, borderRadius: radii.card, backgroundColor: colors.surface.card },
    compact: { width: 260 },
    dimmed: { opacity: colors.interactive.disabledOpacity },
    top: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    info: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
    text: { flex: 1, gap: space.xxs },
    name: { ...typeScale.bodyStrong, color: colors.text.primary },
    meta: { ...typeScale.caption, color: colors.text.secondary },
    unavailable: { ...typeScale.caption, color: colors.text.secondary, fontWeight: '600' },
    book: { alignItems: 'flex-start' },
});
