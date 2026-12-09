import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupplyBoardResponse, SupplySettings } from '@shared-client/supplies';

import { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChipGroup from '../../components/ui/ChipGroup';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import Section from '../../components/ui/Section';
import { SwitchRow } from '../../components/ui/SelectionRow';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useScreenFocused } from '../../hooks/useScreenFocused';
import { translatePlural, useLanguage } from '../../i18n';
import { errorHaptic, successHaptic } from '../../lib/haptics';
import { subscribeToSupplyPushes } from '../../lib/pushNotifications';
import {
    plannedDateText,
    retrySuppliesRead,
    sortSupplyItems,
    suppliesErrorText,
    suppliesFailure,
    suppliesUnavailable,
} from '../../lib/supplies';
import { getSupplyOps, pendingOpsForBranch } from '../../lib/suppliesOpQueue';
import type { RootStackParamList } from '../../navigation/types';
import {
    fetchSuppliesBoard,
    finishSupplyRound,
    startSupplyRound,
    stopSupplyRound,
    suppliesKeys,
    updateSupplyRound,
    updateSupplySettings,
    type SuppliesActor,
} from '../supplies/api';
import { supplyPollInterval } from '../supplies/StaffSuppliesScreen';
import SupplyItemRow from '../supplies/SupplyItemRow';
import { SupplyActionsSheet, SupplyItemSheet } from '../supplies/SupplySheets';
import { useSupplyItemFlow } from '../supplies/useSupplyItemFlow';
import { FinishSheet, RoundSheet } from './ManageSuppliesSheets';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageSupplies'>;

/**
 * «Закупки» of the owner / admin / manager (supplies SPEC §2–§3, the website's /dashboard/supplies): the list of
 * a branch with its planned date and note; «Начать закупку» turns it into a checklist (tap = bought, «Не нашёл»,
 * remove with «Отменить»), refreshed every 15 s while shopping; «Завершить закупку» with a total and the next
 * date; «Отменить закупку» keeps the marks. History and the business's settings. Marks go through the offline
 * queue; start / stop / finish wait until it is sent.
 */
export default function ManageSuppliesScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageSupplies'>>();
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const focused = useScreenFocused();
    const bizId = params.bizId;
    const actor = useMemo<SuppliesActor>(() => ({ kind: 'manager', bizId }), [bizId]);
    // A push (or link) names the branch: ?branch=<id>; else the server's default.
    const [branchPick, setBranchPick] = useState<string | null>(params.branchId ?? params.branch ?? null);
    const [refreshing, setRefreshing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [roundSheet, setRoundSheet] = useState(false);
    const [finishSheet, setFinishSheet] = useState(false);

    const board = useQuery({
        queryKey: suppliesKeys.board(actor, branchPick),
        queryFn: () => fetchSuppliesBoard(actor, branchPick),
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

    const invalidate = () => queryClient.invalidateQueries({ queryKey: suppliesKeys.actor(actor) });

    const refresh = async () => {
        setRefreshing(true);
        try {
            await flow.ops.flush();
            await refetch();
        } finally {
            setRefreshing(false);
        }
    };

    if (board.isLoading) {
        return (
            <Screen testID="manage-supplies-loading">
                <SkeletonList rows={6} avatar={false} />
            </Screen>
        );
    }

    if (!data) {
        const error = board.error;
        const unavailable = !!error && suppliesUnavailable(error);
        const forbidden = !unavailable && !!error && suppliesFailure(error).status === 403;
        if (unavailable || forbidden) {
            return (
                <Screen refreshing={refreshing} onRefresh={refresh} testID={forbidden ? 'manage-supplies-forbidden' : 'manage-supplies-unavailable'}>
                    <EmptyState
                        icon={forbidden ? 'lock-closed-outline' : 'cart-outline'}
                        title={t(forbidden ? 'manageSupplies.forbidden' : 'supplies.unavailableTitle')}
                        message={forbidden ? undefined : t('supplies.unavailableMessage')}
                    />
                </Screen>
            );
        }
        return (
            <Screen refreshing={refreshing} onRefresh={refresh}>
                <ErrorState title={t('supplies.loadError')} onRetry={() => void refetch()} testID="manage-supplies-error" />
            </Screen>
        );
    }

    const { round, settings, today, timeZone } = data.board;
    const branch = data.branches.find((item) => item.id === data.branchId) ?? null;
    const inactive = branch ? !branch.isActive : false;
    const shopping = round.status === 'shopping';
    const items = sortSupplyItems(flow.items, round.status);
    const listed = items.filter((item) => item.status !== 'removed' && item.status !== 'carried');
    const removed = items.filter((item) => item.status === 'removed');
    const pendingCount = listed.filter((item) => item.status === 'pending').length;
    const boughtCount = listed.filter((item) => item.status === 'bought').length;
    const outCount = listed.filter((item) => item.status === 'pending' && item.urgency === 'out').length;
    const carryCount = listed.filter((item) => item.status === 'pending' || item.status === 'not_found').length;
    const waiting = flow.ops.pendingFor(data.branchId);
    const routeParams = { bizId, bizName: params.bizName, tz: params.tz ?? timeZone };

    const refuse = async (error: unknown) => {
        errorHaptic();
        if (!suppliesUnavailable(error)) showToast(suppliesErrorText(suppliesFailure(error), t), 'error');
        await invalidate();
    };

    const run = async (action: () => Promise<unknown>, success: string | null): Promise<boolean> => {
        setBusy(true);
        try {
            await action();
            successHaptic();
            if (success) showToast(success, 'success');
            await invalidate();
            return true;
        } catch (error) {
            await refuse(error);
            return false;
        } finally {
            setBusy(false);
        }
    };

    /** Start / stop / finish only after every queued mark of the branch reached the server (ARCH_REVIEW B4). */
    const queueSent = async (): Promise<boolean> => {
        if (pendingOpsForBranch(getSupplyOps(), data.branchId) === 0) return true;
        await flow.ops.flush();
        if (pendingOpsForBranch(getSupplyOps(), data.branchId) === 0) return true;
        showToast(t('manageSupplies.queueFirst'), 'warning');
        return false;
    };

    const roundId = round.id;

    const start = async () => {
        if (!roundId || !(await queueSent())) return;
        await run(() => startSupplyRound(bizId, { branchId: data.branchId, roundId }), t('manageSupplies.started'));
    };

    const stop = async () => {
        if (!roundId) return;
        const accepted = await confirm({
            title: t('manageSupplies.stopTitle'),
            message: t('manageSupplies.stopBody'),
            confirmLabel: t('manageSupplies.stop'),
            cancelLabel: t('manageSupplies.keepShopping'),
        });
        if (!accepted || !(await queueSent())) return;
        await run(() => stopSupplyRound(bizId, { branchId: data.branchId, roundId }), t('manageSupplies.stopped'));
    };

    const openFinish = async () => {
        if (await queueSent()) setFinishSheet(true);
    };

    const finish = async (values: { totalAmount: number | null; nextDate: string | null }) => {
        if (!roundId || !(await queueSent())) return;
        let carried = 0;
        const done = await run(async () => {
            const result = await finishSupplyRound(bizId, { branchId: data.branchId, roundId, ...values });
            carried = typeof result.carried === 'number' ? result.carried : 0;
        }, null);
        if (!done) return;
        setFinishSheet(false);
        showToast(carried > 0 ? translatePlural(t, 'manageSupplies.finishedCarried', carried) : t('manageSupplies.finished'), 'success');
        void queryClient.invalidateQueries({ queryKey: suppliesKeys.history(bizId, data.branchId) });
    };

    const saveRound = async (patch: { plannedDate: string | null; note: string | null }) => {
        if (await run(() => updateSupplyRound(bizId, { branchId: data.branchId, ...patch }), t('manageSupplies.saved'))) setRoundSheet(false);
    };

    const changeSettings = (patch: Partial<SupplySettings>) => {
        void run(() => updateSupplySettings(bizId, patch), t('manageSupplies.saved'));
    };

    const intro = params.bizName ? <ScreenIntro>{params.bizName}</ScreenIntro> : null;
    const startDisabled = busy || inactive || !roundId || pendingCount === 0 || waiting > 0;

    return (
        <Screen refreshing={refreshing} onRefresh={refresh} testID="manage-supplies-screen">
            {intro}

            {data.branches.length > 1 ? (
                <ChipGroup
                    options={data.branches.map((item) => ({
                        key: item.id,
                        label: item.isActive ? item.name : t('manageSupplies.branchClosed', { name: item.name }),
                    }))}
                    value={data.branchId}
                    onChange={(id) => setBranchPick(id)}
                    accessibilityLabel={t('supplies.branch')}
                    testID="supplies-branches"
                />
            ) : null}

            <Card variant="plain" padding="md" style={styles.round} testID="supplies-round">
                <View style={styles.roundHead}>
                    <Text style={styles.roundTitle}>
                        {round.plannedDate ? t('supplies.plannedOn', { date: plannedDateText(round.plannedDate, t) }) : t('supplies.noDate')}
                    </Text>
                    <StatusPill
                        label={t(shopping ? 'manageSupplies.status.shopping' : 'manageSupplies.status.open')}
                        tone={shopping ? 'warning' : 'neutral'}
                    />
                </View>
                <Text style={styles.roundText}>
                    {[
                        // While shopping the pending count alone read as «0 items · 1 of 1 bought»: show the progress.
                        shopping
                            ? t('manageSupplies.boughtOf', { bought: boughtCount, total: listed.length })
                            : translatePlural(t, 'supplies.items', pendingCount),
                        outCount ? t('manageSupplies.outCount', { count: outCount }) : null,
                    ].filter(Boolean).join(' · ')}
                </Text>
                {round.note ? <Text style={styles.roundText}>{round.note}</Text> : null}
                {!inactive ? (
                    <Button
                        title={t('manageSupplies.editRound')}
                        onPress={() => setRoundSheet(true)}
                        variant="ghost"
                        size="sm"
                        leadingIcon={<Ionicons name="create-outline" size={16} color={colors.accent.text} />}
                        testID="supplies-edit-round"
                    />
                ) : null}
            </Card>

            {inactive ? <FeedbackBanner variant="warning" message={t('supplies.branchInactive')} compact /> : null}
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

            {!inactive ? (
                <View style={styles.actions}>
                    {shopping ? (
                        <>
                            <Button
                                title={t('manageSupplies.finish')}
                                onPress={() => void openFinish()}
                                disabled={busy || waiting > 0}
                                fullWidth
                                size="lg"
                                testID="supplies-finish"
                            />
                            <Button
                                title={t('manageSupplies.stop')}
                                onPress={() => void stop()}
                                disabled={busy || waiting > 0}
                                variant="outline"
                                fullWidth
                                testID="supplies-stop"
                            />
                        </>
                    ) : (
                        <Button
                            title={t('manageSupplies.start')}
                            onPress={() => void start()}
                            disabled={startDisabled}
                            fullWidth
                            size="lg"
                            accessibilityHint={pendingCount === 0 ? t('manageSupplies.startEmptyHint') : undefined}
                            testID="supplies-start"
                        />
                    )}
                    <Button
                        title={t('supplies.add')}
                        onPress={flow.openAdd}
                        variant="secondary"
                        leadingIcon={<Ionicons name="add" size={20} color={colors.text.primary} />}
                        fullWidth
                        testID="supplies-add"
                    />
                </View>
            ) : null}

            <Section title={shopping ? t('manageSupplies.checklistTitle') : t('supplies.listTitle')} caption={shopping ? t('manageSupplies.checklistHint') : undefined}>
                {listed.length ? (
                    <ListGroup testID="supplies-list">
                        {listed.map((item) => {
                            const actions = flow.actionsOf(item);
                            const toggle = item.status === 'bought' ? 'unmark' : item.status === 'pending' ? 'bought' : null;
                            return (
                                <SupplyItemRow
                                    key={item.id}
                                    item={item}
                                    checklist
                                    queued={flow.ops.queued.has(item.id)}
                                    disabled={inactive}
                                    onPress={toggle && !inactive ? () => flow.runAction(item, toggle) : undefined}
                                    onMore={actions.length && !inactive ? () => flow.openActions(item) : undefined}
                                    testID={`supply-item-${item.id}`}
                                />
                            );
                        })}
                    </ListGroup>
                ) : (
                    <EmptyState
                        icon="cart-outline"
                        title={t('supplies.emptyTitle')}
                        message={inactive ? undefined : t('manageSupplies.emptyMessage')}
                        compact
                        action={inactive ? undefined : <Button title={t('supplies.add')} onPress={flow.openAdd} variant="outline" />}
                    />
                )}
            </Section>

            {removed.length ? (
                <Section title={t('supplies.removedTitle')} caption={t('supplies.removedCaption')}>
                    <ListGroup testID="supplies-removed-list">
                        {removed.map((item) => (
                            <SupplyItemRow
                                key={item.id}
                                item={item}
                                queued={flow.ops.queued.has(item.id)}
                                onMore={inactive ? undefined : () => flow.openActions(item)}
                                testID={`supply-item-${item.id}`}
                            />
                        ))}
                    </ListGroup>
                </Section>
            ) : null}

            <ListGroup>
                <ListRow
                    icon="time-outline"
                    title={t('manageSupplies.history')}
                    onPress={() => navigation.navigate('ManageSuppliesHistory', { ...routeParams, branchId: data.branchId, branchName: branch?.name })}
                    testID="supplies-history-link"
                />
            </ListGroup>

            <Section title={t('manageSupplies.settings')} testID="supplies-settings">
                <Card variant="plain" padding="md">
                    <SwitchRow
                        label={t('manageSupplies.staffCanAdd')}
                        hint={t('manageSupplies.staffCanAddHint')}
                        value={settings.staffCanAdd}
                        onChange={(staffCanAdd) => changeSettings({ staffCanAdd })}
                        disabled={busy}
                        testID="supplies-staff-can-add"
                    />
                    <SwitchRow
                        label={t('manageSupplies.notifyOut')}
                        hint={t('manageSupplies.notifyOutHint')}
                        value={settings.notifyOut}
                        onChange={(notifyOut) => changeSettings({ notifyOut })}
                        disabled={busy}
                        testID="supplies-notify-out"
                    />
                    <SwitchRow
                        label={t('manageSupplies.notifyReminders')}
                        hint={t('manageSupplies.notifyRemindersHint')}
                        value={settings.notifyReminders}
                        onChange={(notifyReminders) => changeSettings({ notifyReminders })}
                        disabled={busy}
                        testID="supplies-notify-reminders"
                    />
                </Card>
            </Section>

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
            <RoundSheet
                visible={roundSheet}
                round={round}
                today={today}
                timeZone={timeZone}
                busy={busy}
                onClose={() => setRoundSheet(false)}
                onSave={(patch) => void saveRound(patch)}
            />
            <FinishSheet
                visible={finishSheet}
                round={round}
                today={today}
                timeZone={timeZone}
                carryCount={carryCount}
                busy={busy}
                onClose={() => setFinishSheet(false)}
                onFinish={(values) => void finish(values)}
            />
        </Screen>
    );
}

const styles = StyleSheet.create({
    round: { gap: space.xs },
    roundHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    roundTitle: { ...typeScale.headline, color: colors.text.primary, flex: 1 },
    roundText: { ...typeScale.callout, color: colors.text.secondary },
    actions: { gap: space.sm },
});
