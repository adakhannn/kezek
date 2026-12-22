import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

import MotionPressable from '../../components/ui/MotionPressable';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';

const FIELD_HEIGHT = 48;
const DOCK_PADDING_Y = 10;
/** Where the dock sits: just above the floating tab bar. */
export const SEARCH_DOCK_BOTTOM = layout.tabBarClearance - space.sm;
/** Room the list keeps under its last row so the dock never covers it. */
export const SEARCH_DOCK_CLEARANCE = SEARCH_DOCK_BOTTOM + FIELD_HEIGHT + DOCK_PADDING_Y * 2 + space.lg;

/**
 * The search docked at the bottom of Home (direction C §3.4): a field-shaped button that opens the
 * search sheet and a 48 map button. It never hides or animates on scroll.
 */
export function SearchDock({ query, onOpenSearch, onOpenMap }: {
    /** The applied query, shown in the field instead of the placeholder. */
    query: string;
    onOpenSearch: () => void;
    onOpenMap: () => void;
}) {
    const { t } = useLanguage();
    return (
        <View style={styles.dock} testID="home-search-dock">
            {/* MotionPressable styles its inner view: the wrapper takes the free width. */}
            <View style={styles.fieldCell}>
                <MotionPressable
                    scale="subtle"
                    onPress={onOpenSearch}
                    accessibilityRole="button"
                    accessibilityLabel={query ? `${t('discovery.search.field')}. ${query}` : t('discovery.search.field')}
                    style={styles.field}
                    testID="home-search-open"
                >
                    <Ionicons name="search" size={20} color={colors.text.tertiary} />
                    <Text style={[styles.placeholder, query ? styles.query : null]} numberOfLines={1}>
                        {query || t('discovery.home.searchPlaceholder')}
                    </Text>
                </MotionPressable>
            </View>
            <MotionPressable
                scale="small"
                onPress={onOpenMap}
                accessibilityRole="button"
                accessibilityLabel={t('discovery.home.map')}
                accessibilityHint={t('booking.home.openMapHint')}
                style={styles.mapButton}
                testID="home-map"
            >
                <Ionicons name="map-outline" size={22} color={colors.text.primary} />
            </MotionPressable>
        </View>
    );
}

const styles = StyleSheet.create({
    dock: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingTop: DOCK_PADDING_Y,
        // The dock's ground goes on behind the floating tab bar: rows must not show between the two.
        paddingBottom: SEARCH_DOCK_BOTTOM + DOCK_PADDING_Y,
        paddingHorizontal: layout.gutter,
        backgroundColor: colors.surface.canvas,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
    fieldCell: { flex: 1 },
    field: {
        height: FIELD_HEIGHT,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingHorizontal: space.md,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        backgroundColor: colors.surface.card,
    },
    placeholder: { ...typeScale.body, color: colors.text.tertiary, flex: 1 },
    query: { color: colors.text.primary },
    mapButton: {
        width: FIELD_HEIGHT,
        height: FIELD_HEIGHT,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.light,
        backgroundColor: colors.surface.card,
    },
});
