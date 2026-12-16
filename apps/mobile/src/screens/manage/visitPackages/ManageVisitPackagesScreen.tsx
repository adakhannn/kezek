import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import SegmentedTabs from '../../../components/SegmentedTabs';
import Avatar from '../../../components/ui/Avatar';
import Badge, { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import ChipGroup from '../../../components/ui/ChipGroup';
import EmptyState from '../../../components/ui/EmptyState';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import ListRow from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { SkeletonList } from '../../../components/ui/Skeleton';
import { colors } from '../../../constants/colors';
import { radii, space } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useToast } from '../../../contexts/ToastContext';
import { translatePlural, useLanguage, type MobileI18nKey } from '../../../i18n';
import { getErrorMessage } from '../../../lib/errors';
import type { RootStackParamList } from '../../../navigation/types';
import { shortDate, useCurrentBusinessReady } from '../opsKit/format';
import { todayInTz } from '../opsKit/dates';
import { formatMoney } from '../opsKit/money';
import { LoadError, ScreenSkeleton, Stepper, ui } from '../opsKit/ui';
import { shiftFinanceAnchor } from '../finance/financeData';
import FinancePackagesSection from '../finance/FinancePackagesSection';
import { financePeriodLabel } from '../finance/FinancePeriodPicker';
import { usePlanFeatureGate } from '../billing/planErrors';
import { useTurnOnSection } from '../sections/SectionGate';
import { useBusinessSections } from '../sections/useBusinessSections';
import { clientCardRef } from '../clients/clientsData';
import {
    deactivatePlan,
    fetchDashboardBranches,
    fetchPlans,
    fetchSoldPackages,
    formatBinding,
    canCancelSold,
    planBenefit,
    planName,
    SOLD_STATUS_FILTERS,
    SOLD_STATUS_LABEL,
    SOLD_STATUS_TONE,
    soldClientName,
    soldSaleLine,
    soldVisits,
    type SoldPackage,
    type SoldStatusFilter,
} from './visitPackagesData';
import CancelPackageModal from './CancelPackageModal';

/** "31.12.2026" for a `YYYY-MM-DD` business date, with no time zone shift (MOBILE L10). */
function ymdShort(value: string, timeZone?: string | null): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return match ? `${match[3]}.${match[2]}.${match[1]}` : shortDate(value, timeZone);
}

type Tab = 'plans' | 'sold' | 'uses';

const SOLD_STATUS: Record<SoldStatusFilter, MobileI18nKey> = {
    active: 'ops.packages.sold.statusActive',
    expired: 'ops.packages.sold.statusExpired',
    used_up: 'ops.packages.sold.statusUsedUp',
    cancelled: 'ops.packages.sold.statusCancelled',
    all: 'ops.packages.sold.statusAll',
};

/** The website's /dashboard/visit-packages: the package types (create, edit, deactivate) and the sold packages. */
export default function ManageVisitPackagesScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageVisitPackages'>>();
    const { t, locale } = useLanguage();
    // Visit packages need the «Команда» plan: say so before the form, not after it.
    const planGate = usePlanFeatureGate({ bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null });
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const business = useCurrentBusinessReady(params.bizId);
    // Switched off while clients still have visits: only the sold packages, with their refunds (docs/BUSINESS_SECTIONS.md).
    const sections = useBusinessSections({ bizId: params.bizId });
    const closing = sections.isClosing('visit_packages');
    const turnOn = useTurnOnSection('visit_packages');
    const [chosenTab, setTab] = useState<Tab>(params.tab ?? 'plans');
    const tab: Tab = closing && chosenTab === 'plans' ? 'sold' : chosenTab;
    const [usesMonth, setUsesMonth] = useState(() => todayInTz(params.tz));
    const [soldStatus, setSoldStatus] = useState<SoldStatusFilter>('active');
    const [soldBranch, setSoldBranch] = useState('');
    const [refreshing, setRefreshing] = useState(false);
    const [cancelling, setCancelling] = useState<SoldPackage | null>(null);

    const plans = useQuery({ queryKey: ['manage-visit-plans', params.bizId], queryFn: fetchPlans, enabled: business.ready && tab === 'plans' });
    const branches = useQuery({ queryKey: ['manage-branches-list', params.bizId], queryFn: fetchDashboardBranches, enabled: business.ready && tab === 'sold' });
    const sold = useQuery({
        queryKey: ['manage-visit-sold', params.bizId, soldStatus, soldBranch],
        queryFn: () => fetchSoldPackages(soldStatus, soldBranch),
        enabled: business.ready && tab === 'sold',
    });
    const deactivate = useMutation({
        mutationFn: (planId: string) => deactivatePlan(params.bizId, planId),
        onSuccess: () => showToast(t('ops.packages.deactivateSuccess'), 'success'),
        onError: (error) => showToast(getErrorMessage(error, t('ops.packages.deactivateError'), t), 'error'),
        onSettled: () => queryClient.invalidateQueries({ queryKey: ['manage-visit-plans'] }),
    });

    if (business.error) return <LoadError screen title={t('manager.manage.selectError')} onRetry={business.retry} />;
    if (!business.ready) return <ScreenSkeleton />;

    const routeParams = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };
    const askDeactivate = async (planId: string) => {
        const accepted = await confirm({
            title: t('ops.packages.deactivateTitle'),
            message: t('ops.packages.deactivateConfirm'),
            confirmLabel: t('ops.packages.deactivate'),
            cancelLabel: t('ops.common.cancel'),
            variant: 'danger',
        });
        if (accepted) deactivate.mutate(planId);
    };
    const onRefresh = async () => {
        setRefreshing(true);
        try {
            if (tab === 'uses') await queryClient.invalidateQueries({ queryKey: ['manage-packages-finance', params.bizId] });
            else await (tab === 'plans' ? plans.refetch() : sold.refetch());
        } finally { setRefreshing(false); }
    };


    const createButton = (
        <Button
            title={t('ops.packages.create')}
            onPress={() => { if (!planGate('visit_packages')) navigation.navigate('ManageVisitPackagePlan', routeParams); }}
            leadingIcon={<Ionicons name="add" size={18} color={colors.accent.onFill} />}
            fullWidth
        />
    );
    const planList = plans.data ?? [];
    const soldList = sold.data ?? [];

    return (
        <Screen refreshing={refreshing} onRefresh={onRefresh} testID="manage-visit-packages-screen">
            {closing ? (
                <Section gap={space.md}>
                    {turnOn.error ? <FeedbackBanner variant="danger" message={turnOn.error} compact /> : null}
                    <FeedbackBanner
                        variant="info"
                        title={t('sections.closing.title')}
                        // The default list is exactly those packages; another filter shows other ones, so no number then.
                        message={[
                            soldStatus === 'active' && !soldBranch && sold.data ? t('sections.closing.left', { packages: soldList.length }) : null,
                            t('sections.closing.text'),
                        ].filter(Boolean).join(' ')}
                    />
                    {sections.canEdit ? (
                        <Button title={t('sections.turnOn')} onPress={() => void turnOn.turnOn(params.bizId)} loading={turnOn.saving} variant="outline" testID="section-turn-on" />
                    ) : null}
                </Section>
            ) : null}
            <SegmentedTabs
                tabs={[
                    ...(closing ? [] : [{ key: 'plans' as const, label: t('ops.packages.tabPlans') }]),
                    { key: 'sold' as const, label: t('ops.packages.tabSold') },
                    // The undo of a wrongly used visit, reachable here also while «Финансы» are off.
                    { key: 'uses' as const, label: t('ops.packages.tabUses') },
                ]}
                value={tab}
                onChange={setTab}
                testID="visit-packages-tabs"
            />
            {tab === 'uses' ? (
                <>
                    <Stepper
                        label={financePeriodLabel('month', usesMonth, locale)}
                        onPrev={() => setUsesMonth(shiftFinanceAnchor('month', usesMonth, -1))}
                        onNext={() => setUsesMonth(shiftFinanceAnchor('month', usesMonth, 1))}
                        prevLabel={t('ops.common.prev')}
                        nextLabel={t('ops.common.next')}
                        testID="package-uses-month"
                    />
                    <FinancePackagesSection bizId={params.bizId} period="month" anchor={usesMonth} branchId="all" timeZone={params.tz} usesOnly />
                </>
            ) : tab === 'plans' ? (
                plans.isLoading ? <SkeletonList rows={3} avatar={false} testID="visit-plans-loading" /> : plans.error ? (
                    <LoadError title={t('ops.packages.loadError')} onRetry={() => void plans.refetch()} />
                ) : planList.length === 0 ? (
                    <EmptyState icon="pricetags-outline" title={t('ops.packages.empty')} message={t('ops.packages.emptyHint')} action={createButton} />
                ) : (
                    <>
                        {createButton}
                        {sections.isOff('finance') && planList.some((plan) => plan.is_active && plan.price != null)
                            ? <FeedbackBanner variant="info" message={t('sections.financeSale')} compact /> : null}
                        <Section gap={space.md}>
                            {planList.map((plan) => (
                                <View key={plan.id} style={[styles.item, !plan.is_active ? styles.inactive : null]} testID={`visit-plan-${plan.id}`}>
                                    <ListRow
                                        icon="pricetags-outline"
                                        iconTone={plan.is_active ? 'accent' : 'neutral'}
                                        title={planName(plan, locale)}
                                        subtitle={`${translatePlural(t, 'ops.packages.visitCount', plan.visit_count)} · ${t('ops.packages.validFor', { days: translatePlural(t, 'common.days', plan.validity_days) })}`}
                                        trailing={<StatusPill label={t(plan.is_active ? 'ops.packages.active' : 'ops.packages.inactive')} tone={plan.is_active ? 'success' : 'neutral'} />}
                                        onPress={() => navigation.navigate('ManageVisitPackagePlan', { ...routeParams, planId: plan.id })}
                                        accessibilityHint={t('ops.packages.edit')}
                                        numberOfLines={2}
                                    />
                                    <View style={styles.terms}>
                                        <Text style={ui.muted}>{planBenefit(plan, t)}</Text>
                                        <Text style={ui.muted}>{t('ops.packages.binding')}: {formatBinding(plan, t)}</Text>
                                    </View>
                                    {plan.is_active ? (
                                        <View style={styles.actions}>
                                            <Button
                                                title={t('ops.packages.deactivate')}
                                                accessibilityLabel={`${t('ops.packages.deactivate')}: ${planName(plan, locale)}`}
                                                onPress={() => void askDeactivate(plan.id)}
                                                variant="ghost"
                                                size="sm"
                                                textStyle={styles.dangerText}
                                                loading={deactivate.isPending && deactivate.variables === plan.id}
                                            />
                                        </View>
                                    ) : null}
                                </View>
                            ))}
                        </Section>
                    </>
                )
            ) : (
                <Section gap={space.md}>
                    <ChipGroup
                        options={SOLD_STATUS_FILTERS.map((key) => ({ key, label: t(SOLD_STATUS[key]) }))}
                        value={soldStatus}
                        onChange={setSoldStatus}
                        accessibilityLabel={t('ops.packages.sold.filterStatus')}
                        testID="sold-status"
                    />
                    {(branches.data ?? []).length > 0 ? (
                        <ChipGroup
                            options={[{ key: '', label: t('ops.packages.sold.branchAll') }, ...(branches.data ?? []).map((branch) => ({ key: branch.id, label: branch.name }))]}
                            value={soldBranch}
                            onChange={setSoldBranch}
                            accessibilityLabel={t('ops.packages.sold.filterBranch')}
                            testID="sold-branch"
                        />
                    ) : null}
                    {sold.isLoading ? <SkeletonList rows={4} testID="visit-sold-loading" /> : sold.error ? (
                        <LoadError title={t('ops.packages.loadError')} onRetry={() => void sold.refetch()} />
                    ) : soldList.length === 0 ? (
                        <EmptyState compact icon="pricetags-outline" title={t('ops.packages.sold.empty')} />
                    ) : (
                        <Section gap={space.md}>
                            {soldList.map((pkg) => {
                                const client = soldClientName(pkg, t);
                                const plan = pkg.plan_name_ru ? planName({ name_ru: pkg.plan_name_ru, name_ky: pkg.plan_name_ky, name_en: pkg.plan_name_en }, locale) : '—';
                                const remaining = soldVisits(pkg);
                                const status = pkg.status ?? null;
                                const lines = [
                                    `${t('ops.packages.sold.colPlan')}: ${plan}`,
                                    soldSaleLine(pkg, t),
                                    [
                                        pkg.branch_name ? `${t('ops.packages.sold.branch')}: ${pkg.branch_name}` : null,
                                        pkg.sold_by_name ? `${t('ops.packages.sold.seller')}: ${pkg.sold_by_name}` : null,
                                    ].filter(Boolean).join(' · ') || null,
                                    `${t('ops.packages.sold.colValidUntil')}: ${ymdShort(pkg.valid_until, params.tz)} · ${t('ops.packages.sold.colPurchased')}: ${shortDate(pkg.purchased_at, params.tz)}`,
                                    status === 'cancelled'
                                        ? t('ops.packages.sold.cancelledLine', {
                                              reason: pkg.cancel_reason ?? '—',
                                              amount: formatMoney(pkg.refund_amount ?? 0, t),
                                          }) + (pkg.cancelled_by_name ? ` (${pkg.cancelled_by_name})` : '')
                                        : null,
                                ].filter((line): line is string => !!line);
                                return (
                                    <View key={pkg.id} style={styles.item} testID={`sold-package-${pkg.id}`}>
                                        <ListRow
                                            leading={<Avatar name={client} size={40} />}
                                            title={client}
                                            subtitle={lines.join('\n')}
                                            subtitleNumberOfLines={lines.length}
                                            // A sold package opens its client's card (a deleted account has none).
                                            onPress={pkg.client_id ? () => navigation.navigate('ManageClientCard', { ...routeParams, clientRef: clientCardRef(`a:${pkg.client_id}`) }) : undefined}
                                            accessibilityHint={pkg.client_id ? t('clientCard.list.openHint') : undefined}
                                            testID={`sold-open-card-${pkg.id}`}
                                            trailing={(
                                                <View style={styles.remaining}>
                                                    <View accessible accessibilityLabel={`${t('ops.packages.sold.colRemaining')}: ${remaining}`}>
                                                        <Badge label={remaining} tone={status === 'active' || (!status && pkg.remaining_visits > 0) ? 'accent' : 'neutral'} size="md" />
                                                    </View>
                                                    {status ? <StatusPill label={t(SOLD_STATUS_LABEL[status])} tone={SOLD_STATUS_TONE[status]} testID={`sold-status-${pkg.id}`} /> : null}
                                                </View>
                                            )}
                                        />
                                        {canCancelSold(pkg) ? (
                                            <View style={styles.actions}>
                                                <Button
                                                    title={t('ops.packages.cancel.button')}
                                                    accessibilityLabel={`${t('ops.packages.cancel.button')}: ${client}, ${plan}`}
                                                    onPress={() => setCancelling(pkg)}
                                                    variant="ghost"
                                                    size="sm"
                                                    textStyle={styles.dangerText}
                                                    testID={`sold-cancel-${pkg.id}`}
                                                />
                                            </View>
                                        ) : null}
                                    </View>
                                );
                            })}
                        </Section>
                    )}
                    <CancelPackageModal bizId={params.bizId} pkg={cancelling} clientName={cancelling ? soldClientName(cancelling, t) : ''} onClose={() => setCancelling(null)} />
                </Section>
            )}
        </Screen>
    );
}

const styles = StyleSheet.create({
    item: {
        backgroundColor: colors.surface.card,
        borderRadius: radii.lg,
        paddingHorizontal: space.lg,
        paddingBottom: space.md,
        gap: space.sm,
    },
    inactive: { opacity: 0.75 },
    terms: { gap: space.xxs },
    actions: {
        alignItems: 'flex-end',
        paddingTop: space.xs,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
    dangerText: { color: colors.tone.danger.fg },
    remaining: { alignItems: 'flex-end', gap: space.xs },
});
