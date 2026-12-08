import { useQuery } from '@tanstack/react-query';
import { Text, View, StyleSheet } from 'react-native';

import ErrorState from '../../components/ui/ErrorState';
import { ListGroup } from '../../components/ui/ListRow';
import Sheet from '../../components/ui/Sheet';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { supabase } from '../../lib/supabase';
import { shortAddress } from '../../utils/address';
import { mapSelectionToBranch } from '../business/salon/salonModel';
import { BookingOptionRow } from './BookingStepLayout';

export type BranchService = { id: string; name_ru: string; branch_id: string };

/** Every active service of the salon with its branch: the branch sheet maps the choice by name. */
export function useSalonServiceBranches(bizId: string | null | undefined, enabled: boolean) {
    return useQuery<BranchService[]>({
        queryKey: ['booking-branch-services', bizId],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('services')
                .select('id, name_ru, branch_id')
                .eq('biz_id', bizId!)
                .eq('active', true);
            if (error) throw error;
            return (data ?? []) as BranchService[];
        },
        enabled: !!bizId && enabled,
        staleTime: 60_000,
    });
}

/**
 * The branches where every chosen service exists (same `name_ru` — the salon page's mapping), each
 * with the chosen services mapped to that branch's copies. The current branch keeps its own ids.
 */
export function branchesForSelection<B extends { id: string }>(
    branches: readonly B[],
    services: readonly BranchService[],
    serviceIds: readonly string[],
    currentBranchId: string,
): { branch: B; serviceIds: string[] }[] {
    return branches.flatMap((branch) => {
        if (branch.id === currentBranchId) return [{ branch, serviceIds: [...serviceIds] }];
        const mapped = mapSelectionToBranch(serviceIds, services, branch.id);
        return mapped.length === serviceIds.length && mapped.length > 0 ? [{ branch, serviceIds: mapped }] : [];
    });
}

type SheetBranch = { id: string; name: string; address?: string | null };

/**
 * «Филиал» (direction C §3.6): the branches that have every chosen service, name + short address,
 * the current one with the ink ✓. Choosing one carries the services over (the caller switches).
 */
export default function BranchSheet({ visible, onClose, bizId, branches, serviceIds, value, onSelect }: {
    visible: boolean;
    onClose: () => void;
    bizId: string | null | undefined;
    branches: readonly SheetBranch[];
    serviceIds: readonly string[];
    value: string;
    onSelect: (branchId: string, serviceIds: string[]) => void;
}) {
    const { t } = useLanguage();
    const query = useSalonServiceBranches(bizId, visible);
    let body;
    if (query.isLoading) {
        body = <View accessibilityLabel={t('common.loading')}><SkeletonList rows={2} /></View>;
    } else if (query.isError || !query.data) {
        body = <ErrorState compact retryLabel={t('booking.retry')} onRetry={() => void query.refetch()} testID="booking-branch-sheet-error" />;
    } else {
        const options = branchesForSelection(branches, query.data, serviceIds, value);
        body = (
            <View style={styles.body}>
                <ListGroup>
                    {options.map(({ branch, serviceIds: mapped }) => (
                        <BookingOptionRow
                            key={branch.id}
                            title={branch.name}
                            subtitle={shortAddress(branch.address)}
                            accessibilityLabel={[branch.name, branch.address?.trim()].filter(Boolean).join(', ')}
                            selected={value === branch.id}
                            onPress={() => onSelect(branch.id, mapped)}
                            testID={`booking-branch-option-${branch.id}`}
                        />
                    ))}
                </ListGroup>
                {options.length <= 1 ? <Text style={styles.note}>{t('booking.sheet.branchEmpty')}</Text> : null}
            </View>
        );
    }
    return (
        <Sheet visible={visible} onClose={onClose} title={t('booking.step.branch')} testID="booking-branch-sheet">
            {body}
        </Sheet>
    );
}

const styles = StyleSheet.create({
    body: { gap: space.md },
    note: { ...typeScale.caption, color: colors.text.secondary },
});
