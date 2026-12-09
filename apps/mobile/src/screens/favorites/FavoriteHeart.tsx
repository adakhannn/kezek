import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import MotionPressable from '../../components/ui/MotionPressable';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { useLanguage } from '../../i18n';
import { selectionHaptic } from '../../lib/haptics';
import { BranchPickerSheet, type PickerBranch } from './BranchPickerSheet';
import { useFavoriteToggle } from './useFavorites';

/**
 * The ♡ button (favorites CONTRACT §5A): outline when not saved, filled when saved. 44×44 touch target;
 * the label names the action and the salon («Добавить Barber X в избранное»).
 */
export function FavoriteHeart({ active, name, onPress, size = 24, testID }: {
    active: boolean;
    name: string;
    onPress: () => void;
    size?: number;
    testID?: string;
}) {
    const { t } = useLanguage();
    return (
        <MotionPressable
            onPress={() => {
                selectionHaptic();
                onPress();
            }}
            scale="small"
            hitSlop={4}
            style={styles.heart}
            accessibilityRole="button"
            accessibilityLabel={t(active ? 'favorites.removeA11y' : 'favorites.addA11y', { name })}
            accessibilityState={{ selected: active }}
            testID={testID}
        >
            <Ionicons
                name={active ? 'heart' : 'heart-outline'}
                size={size}
                color={active ? colors.tone.promo.fg : colors.text.secondary}
            />
        </MotionPressable>
    );
}

/** The heart of one branch (map card, «Лучшие мастера»): toggles that branch directly. */
export function BranchFavoriteButton({ branchId, name, testID }: { branchId: string; name: string; testID?: string }) {
    const favorites = useFavoriteToggle();
    if (!favorites.available) return null;
    const active = favorites.isFavorite(branchId);
    return (
        <FavoriteHeart
            active={active}
            name={name}
            onPress={() => void favorites.toggle(branchId, !active)}
            testID={testID ?? `favorite-branch-${branchId}`}
        />
    );
}

/**
 * The heart of a salon page: filled when any of its branches is saved. One active branch → toggles it;
 * several → the branch picker sheet (signed out: the sign-in comes after the branch is picked).
 */
export function BusinessFavoriteButton({ name, branches, testID = 'business-favorite' }: {
    name: string;
    branches: readonly PickerBranch[];
    testID?: string;
}) {
    const favorites = useFavoriteToggle();
    const [pickerOpen, setPickerOpen] = useState(false);
    if (!favorites.available || branches.length === 0) return null;
    const active = branches.some((branch) => favorites.isFavorite(branch.id));
    const single = branches.length === 1 ? branches[0] : null;
    return (
        <>
            <FavoriteHeart
                active={active}
                name={name}
                onPress={() => {
                    if (single) void favorites.toggle(single.id, !active);
                    else setPickerOpen(true);
                }}
                testID={testID}
            />
            {single ? null : (
                <BranchPickerSheet
                    visible={pickerOpen}
                    branches={branches}
                    isFavorite={favorites.isFavorite}
                    onToggle={(branchId) => {
                        if (!favorites.signedIn) setPickerOpen(false);
                        void favorites.toggle(branchId, !favorites.isFavorite(branchId));
                    }}
                    onClose={() => setPickerOpen(false)}
                />
            )}
        </>
    );
}

const styles = StyleSheet.create({
    heart: { minWidth: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
});
