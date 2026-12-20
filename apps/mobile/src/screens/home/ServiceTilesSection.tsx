import { Ionicons } from '@expo/vector-icons';
import { useState, type ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import MotionPressable from '../../components/ui/MotionPressable';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { selectionHaptic } from '../../lib/haptics';
import { useLanguage, type MobileI18nKey } from '../../i18n';

import type { SpecialtySlug, SpecialtyTile } from './homeAvailability';

type IconName = ComponentProps<typeof Ionicons>['name'];

const COLUMNS = 4;
const GAP = space.sm;
const TILE_MIN_HEIGHT = 84;

/** One drawn icon per specialty, from the same outline set as the rest of the app. */
export const SPECIALTY_ICONS: Record<SpecialtySlug, IconName> = {
    hair: 'cut-outline',
    barber: 'man-outline',
    nails: 'hand-left-outline',
    brows_lashes: 'eye-outline',
    cosmetology: 'water-outline',
    massage: 'body-outline',
    makeup: 'color-palette-outline',
};

export const SPECIALTY_LABEL_KEYS: Record<SpecialtySlug, MobileI18nKey> = {
    hair: 'discovery.specialty.hair',
    barber: 'discovery.specialty.barber',
    nails: 'discovery.specialty.nails',
    brows_lashes: 'discovery.specialty.brows_lashes',
    cosmetology: 'discovery.specialty.cosmetology',
    massage: 'discovery.specialty.massage',
    makeup: 'discovery.specialty.makeup',
};

/**
 * «Что сделаем?» tiles (direction C §3.1): only specialties that have salons for the client's side,
 * four equal columns, a second row for 5–7. Zero or one tile is chosen; the chosen one fills with
 * ink, tapping it again shows all salons. Loading: four tile skeletons. Failure or no tiles: nothing
 * (the tiles are a filter, the rest of home works).
 */
export function ServiceTilesSection({ tiles, loading, value, onChange, testID = 'home-tiles' }: {
    tiles: readonly SpecialtyTile[];
    loading: boolean;
    value: SpecialtySlug | null;
    onChange: (slug: SpecialtySlug | null) => void;
    testID?: string;
}) {
    const { t } = useLanguage();
    const [width, setWidth] = useState(0);
    const tileWidth = width > 0 ? (width - GAP * (COLUMNS - 1)) / COLUMNS : undefined;

    // One tile filters nothing (audit U24); a chosen one stays so it can be turned off.
    if (!loading && (tiles.length === 0 || (tiles.length === 1 && !value))) return null;

    return (
        <View
            style={styles.grid}
            onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
            accessibilityLabel={t('discovery.home.question')}
            testID={testID}
        >
            {loading
                ? Array.from({ length: COLUMNS }, (_, index) => (
                    <SkeletonBlock key={index} width={tileWidth ?? '22%'} height={TILE_MIN_HEIGHT} radius={radii.card} />
                ))
                : tiles.map(({ slug }) => {
                    const selected = slug === value;
                    const label = t(SPECIALTY_LABEL_KEYS[slug]);
                    return (
                        <MotionPressable
                            key={slug}
                            scale="small"
                            animateColors
                            onPress={() => {
                                selectionHaptic();
                                onChange(selected ? null : slug);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={label}
                            accessibilityState={{ selected }}
                            style={[styles.tile, tileWidth ? { width: tileWidth } : styles.tileFallback, selected ? styles.tileSelected : null]}
                            testID={`${testID}-${slug}`}
                        >
                            <Ionicons name={SPECIALTY_ICONS[slug]} size={22} color={selected ? colors.selected.onFill : colors.text.primary} />
                            <Text style={[styles.label, selected ? styles.labelSelected : null]} numberOfLines={2}>{label}</Text>
                        </MotionPressable>
                    );
                })}
        </View>
    );
}

const styles = StyleSheet.create({
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
    tile: {
        minHeight: TILE_MIN_HEIGHT,
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.xs,
        paddingTop: space.md,
        paddingHorizontal: 6,
        paddingBottom: 10,
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
    },
    tileFallback: { width: 76 },
    tileSelected: { backgroundColor: colors.selected.fill },
    label: { ...typeScale.caption, fontWeight: '500', color: colors.text.primary, textAlign: 'center' },
    labelSelected: { color: colors.selected.onFill },
});
