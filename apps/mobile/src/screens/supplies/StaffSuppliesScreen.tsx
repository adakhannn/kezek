import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import type { SupplyBoardResponse } from '@shared-client/supplies';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChipGroup from '../../components/ui/ChipGroup';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import Section from '../../components/ui/Section';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useCurrentStaff } from '../../hooks/useCurrentStaff';
import { useScreenFocused } from '../../hooks/useScreenFocused';
import { translatePlural, useLanguage } from '../../i18n';
import { subscribeToSupplyPushes } from '../../lib/pushNotifications';
import { plannedDateText, retrySuppliesRead, sortSupplyItems, suppliesFailure, suppliesUnavailable } from '../../lib/supplies';
import type { RootStackParamList } from '../../navigation/types';
import { fetchSuppliesBoard, suppliesKeys, type SuppliesActor } from './api';
import SupplyItemRow from './SupplyItemRow';
import { SupplyActionsSheet, SupplyItemSheet } from './SupplySheets';
import { useSupplyItemFlow } from './useSupplyItemFlow';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'StaffSupplies'>;

/** While the purchase is in progress both screens read the list again this often (SPEC §3 «Two shoppers»). */
export const SUPPLIES_POLL_MS = 15_000;

/** Poll only a visible screen whose purchase is in progress. */
export function supplyPollInterval(data: SupplyBoardResponse | undefined, focused: boolean): number | false {
    return focused && data?.board.round.status === 'shopping' ? SUPPLIES_POLL_MS : false;
}

/**
 * «Закупки» of the master (supplies SPEC §2, §7): the branch's list for the next purchase, adding an item (with
 * names bought before, urgency, quantity and a note; «Тоже нужно» when it is already listed), editing,
 * removing and restoring one's own pending items. Read-only when the business turned adding off; «Идёт
 * закупка» while the manager shops. A branch picker only for a master of several branches.
 */
export default function StaffSuppliesScreen() {
    const navigation = useNavigation<Navigation>();
    const route = useRoute<RouteProp<RootStackParamList, 'StaffSupplies'>>();
    const { t } = useLanguage();
    const focused = useScreenFocused();
    const currentStaff = useCurrentStaff();
    const [branchPick, setBranchPick] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);

    // A push names the card it is about (a master in several businesses): use it when it is one of ours.
    const requested = route.params?.staffId;
    const card = (requested ? currentStaff.staffRecords.find((record) => record.id === requested) : undefined) ?? currentStaff.staffInfo;
    const staffId = card?.id ?? null;
    const actor = useMemo<SuppliesActor>(() => ({ kind: 'staff', staffId: staffId ?? '' }), [staffId]);

    const board = useQuery({
        queryKey: suppliesKeys.board(actor, branchPick),
        queryFn: () => fetchSuppliesBoard(actor, branchPick),
        enabled: !!staffId,
        retry: retrySuppliesRead,
        placeholderData: (previous) => previous,
        refetchInterval: (query) => supplyPollInterval(query.state.data as SupplyBoardResponse | undefined, focused),
        refetchIntervalInBackground: false,
    });
    const { refetch } = board;
    const data = board.data ?? null;
    const branchId = data?.branchId ?? null;
    const flow = useSupplyItemFlow({ actor, branchId, board: data?.board ?? null, onRefusal: refetch });

    useEffect(() => subscribeToSupplyPushes(() => void refetch()), [refetch]);

    const refresh = async () => {
        setRefreshing(true);
        try {
            await flow.ops.flush();
            await refetch();
        } finally {
            setRefreshing(false);
        }
    };

    if (currentStaff.isLoading || (!!staffId && board.isLoading)) {
        return (
            <Screen testID="staff-supplies-loading">
                <SkeletonList rows={6} avatar={false} />
            </Screen>
        );
    }

    if (!card) {
        return (
            <Screen>
                {currentStaff.needsSelection ? (
                    <EmptyState
                        icon="briefcase-outline"
                        title={t('staff.chooseBusinessOnTab', { tab: t('nav.staffTab') })}
                        action={<Button title={t('staff.openTab', { tab: t('nav.staffTab') })} onPress={() => navigation.navigate('Main', { screen: 'Staff' })} fullWidth />}
                    />
                ) : (
                    <EmptyState icon="briefcase-outline" title={t('staff.notStaff')} message={t('staff.workspace.notStaffMessage')} />
                )}
            </Screen>
        );
    }

    if (!data) {
        const error = board.error;
        if (error && suppliesUnavailable(error)) {
            return (
                <Screen refreshing={refreshing} onRefresh={refresh} testID="staff-supplies-unavailable">
                    <EmptyState icon="cart-outline" title={t('supplies.unavailableTitle')} message={t('supplies.unavailableMessage')} />
                </Screen>
            );
        }
        if (error && suppliesFailure(error).status === 403) {
            return (
                <Screen refreshing={refreshing} onRefresh={refresh} testID="staff-supplies-forbidden">
                    <EmptyState icon="lock-closed-outline" title={t('supplies.forbiddenTitle')} message={t('supplies.forbiddenMessage')} />
                </Screen>
            );
        }
        return (
            <Screen refreshing={refreshing} onRefresh={refresh}>
                <ErrorState title={t('supplies.loadError')} onRetry={() => void refetch()} testID="staff-supplies-error" />
            </Screen>
        );
    }

    const { round, canAdd } = data.board;
    const branch = data.branches.find((item) => item.id === data.branchId) ?? null;
    const inactive = branch ? !branch.isActive : false;
    const shopping = round.status === 'shopping';
    const items = sortSupplyItems(flow.items, round.status);
    const listed = items.filter((item) => item.status !== 'removed' && item.status !== 'carried');
    const removedOwn = items.filter((item) => item.status === 'removed' && item.isOwn);
    const pendingCount = listed.filter((item) => item.status === 'pending').length;
    const waiting = flow.ops.pendingFor(data.branchId);
    const businessName = currentStaff.staffRecords.length > 1 ? card.business?.name : null;
    const addAllowed = canAdd && !inactive;

    return (
        <Screen refreshing={refreshing} onRefresh={refresh} testID="staff-supplies-screen">
            {businessName ? <ScreenIntro>{businessName}</ScreenIntro> : null}

            {data.branches.length > 1 ? (
                <ChipGroup
                    options={data.branches.map((item) => ({ key: item.id, label: item.name }))}
                    value={data.branchId}
                    onChange={(id) => setBranchPick(id)}
                    accessibilityLabel={t('supplies.branch')}
                    testID="supplies-branches"
                />
            ) : null}

            <Card variant="plain" padding="md" style={styles.summary} testID="supplies-summary">
                <View style={styles.summaryRow}>
                    <Ionicons name="calendar-outline" size={18} color={colors.text.secondary} />
                    <Text style={styles.summaryTitle}>
                        {round.plannedDate ? t('supplies.plannedOn', { date: plannedDateText(round.plannedDate, t) }) : t('supplies.noDate')}
                    </Text>
                </View>
                <Text style={styles.summaryText}>{translatePlural(t, 'supplies.items', pendingCount)}</Text>
                {round.note ? <Text style={styles.summaryText}>{round.note}</Text> : null}
            </Card>

            {shopping ? <FeedbackBanner variant="info" title={t('supplies.shoppingTitle')} message={t('supplies.shoppingMessage')} compact /> : null}
            {inactive ? <FeedbackBanner variant="warning" message={t('supplies.branchInactive')} compact /> : null}
            {!canAdd && !inactive ? <FeedbackBanner variant="info" message={t('supplies.readOnly')} compact /> : null}
            {waiting > 0 ? (
                <FeedbackBanner variant="warning" message={translatePlural(t, 'supplies.queue.pending', waiting)} compact />
            ) : null}
            {flow.lastRemoved ? (
                <FeedbackBanner
                    variant="info"
                    message={t('supplies.removedToast', { name: flow.lastRemoved.name })}
                    compact
                    action={<Button title={t('supplies.undo')} onPress={flow.undoRemove} size="sm" variant="outline" testID="supplies-undo" />}
                />
            ) : null}

            {addAllowed ? (
                <Button
                    title={t('supplies.add')}
                    onPress={flow.openAdd}
                    leadingIcon={<Ionicons name="add" size={20} color={colors.accent.onFill} />}
                    fullWidth
                    testID="supplies-add"
                />
            ) : null}

            <Section title={t('supplies.listTitle')}>
                {listed.length ? (
                    <ListGroup testID="supplies-list">
                        {listed.map((item) => {
                            const actions = flow.actionsOf(item);
                            return (
                                <SupplyItemRow
                                    key={item.id}
                                    item={item}
                                    queued={flow.ops.queued.has(item.id)}
                                    onMore={actions.length ? () => flow.openActions(item) : undefined}
                                    testID={`supply-item-${item.id}`}
                                />
                            );
                        })}
                    </ListGroup>
                ) : (
                    <EmptyState
                        icon="cart-outline"
                        title={t('supplies.emptyTitle')}
                        message={addAllowed ? t('supplies.emptyMessage') : undefined}
                        compact
                        action={addAllowed ? <Button title={t('supplies.add')} onPress={flow.openAdd} variant="outline" /> : undefined}
                    />
                )}
            </Section>

            {removedOwn.length ? (
                <Section title={t('supplies.removedTitle')} caption={t('supplies.removedCaption')}>
                    <ListGroup testID="supplies-removed-list">
                        {removedOwn.map((item) => (
                            <SupplyItemRow
                                key={item.id}
                                item={item}
                                queued={flow.ops.queued.has(item.id)}
                                onMore={flow.actionsOf(item).length ? () => flow.openActions(item) : undefined}
                                testID={`supply-item-${item.id}`}
                            />
                        ))}
                    </ListGroup>
                </Section>
            ) : null}

            {branchId ? (
                <SupplyItemSheet
                    visible={!!flow.form}
                    item={flow.form?.item ?? null}
                    actor={actor}
                    branchId={branchId}
                    busy={flow.busy}
                    onClose={flow.closeForm}
                    onSubmit={flow.submitForm}
                />
            ) : null}
            <SupplyActionsSheet
                item={flow.actionsFor}
                actions={flow.actionsFor ? flow.actionsOf(flow.actionsFor) : []}
                onClose={flow.closeActions}
                onAction={flow.runAction}
            />
        </Screen>
    );
}

const styles = StyleSheet.create({
    summary: { gap: space.xs, borderRadius: radii.card },
    summaryRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    summaryTitle: { ...typeScale.headline, color: colors.text.primary, flex: 1 },
    summaryText: { ...typeScale.callout, color: colors.text.secondary },
});
