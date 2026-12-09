import { StyleSheet, Text, View } from 'react-native';

import Sheet from '../../components/ui/Sheet';
import { CheckboxRow } from '../../components/ui/SelectionRow';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { shortAddress } from '../../utils/address';
import { formatStaffName } from '../../utils/i18n';

export type PickerBranch = { id: string; name: string; address?: string | null };

/**
 * «Какой филиал добавить?» (favorites CONTRACT §5A): the salon's active branches, a check per branch;
 * each tick adds or removes that branch at once (the website's popover does the same).
 */
export function BranchPickerSheet({ visible, branches, isFavorite, onToggle, onClose }: {
    visible: boolean;
    branches: readonly PickerBranch[];
    isFavorite: (branchId: string) => boolean;
    onToggle: (branchId: string) => void;
    onClose: () => void;
}) {
    const { t, locale } = useLanguage();
    return (
        <Sheet visible={visible} onClose={onClose} title={t('favorites.pickBranch')} testID="favorite-branch-picker">
            <Text style={styles.hint}>{t('favorites.pickBranchHint')}</Text>
            <View>
                {branches.map((branch) => {
                    const address = shortAddress(branch.address ?? null);
                    return (
                        <CheckboxRow
                            key={branch.id}
                            label={formatStaffName(branch.name, locale)}
                            hint={address ?? undefined}
                            checked={isFavorite(branch.id)}
                            onChange={() => onToggle(branch.id)}
                            testID={`favorite-pick-${branch.id}`}
                        />
                    );
                })}
            </View>
        </Sheet>
    );
}

const styles = StyleSheet.create({
    hint: { ...typeScale.caption, color: colors.text.secondary, marginBottom: space.sm },
});
