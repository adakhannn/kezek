import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import SegmentedTabs from '../../../components/SegmentedTabs';
import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { CheckboxRow } from '../../../components/ui/SelectionRow';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useToast } from '../../../contexts/ToastContext';
import { translatePlural, useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import {
    aiPlanLines,
    aiTrialNotes,
    billingErrorMessage,
    billingKeys,
    daysUntil,
    fetchBillingOverview,
    formatTyiyn,
    invoiceView,
    isCurrentPlan,
    isOverLimit,
    planChoice,
    planName,
    planNameByCode,
    planState,
    prelaunchUsageRows,
    setDowngrade,
    setOnlineStaff,
    type OnlineStaff,
    setRenewal,
    usageRows,
    type BillingCycle,
    type BillingOverview,
    type BillingPlan,
} from './billingData';
import { dateText, InvoiceRow, PlanCard, STATUS_VIEW, UsageMeter, type PlanAction } from './billingUi';

type Navigation = NativeStackNavigationProp<RootStackParamList>;

/**
 * «Тариф» of the business cabinet (TARIFFS §9, the website's /dashboard/billing): the plan in force
 * and its state, renewal, usage against the limits, open invoices, the plans and the owner's choice.
 * Owner, admin and manager see it; only the owner (can_manage) chooses and changes the plan.
 */
export default function ManageBillingScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageBilling'>>();
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const [cycle, setCycle] = useState<BillingCycle>('month');
    const [busy, setBusy] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const routeParams = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };

    const query = useQuery({ queryKey: billingKeys.overview(params.bizId), queryFn: () => fetchBillingOverview(params.bizId) });

    if (query.isLoading) return <ScreenSkeleton testID="billing-loading" />;
    if (query.error || !query.data) {
        return <LoadError screen title={t('billing.error.load')} onRetry={() => void query.refetch()} />;
    }

    const data = query.data;
    const state = planState(data);
    const launched = state !== 'prelaunch';
    const ent = data.entitlements;
    const sub = ent?.subscription ?? null;
    const plans = data.plans ?? [];
    const tz = params.tz;
    const prelaunchRows = launched ? [] : prelaunchUsageRows(ent);

    const refresh = async () => {
        setRefreshing(true);
        try { await query.refetch(); } finally { setRefreshing(false); }
    };

    const run = async (key: string, action: () => Promise<unknown>, success: string) => {
        setBusy(key);
        try {
            await action();
            showToast(success, 'success');
            await queryClient.invalidateQueries({ queryKey: billingKeys.overview(params.bizId) });
        } catch (error) {
            showToast(billingErrorMessage(error, t('billing.error.save'), t), 'error');
        } finally {
            setBusy(null);
        }
    };

    const periodEnd = dateText(sub?.current_period_end, tz, t);

    const cancelRenewal = async () => {
        const accepted = await confirm({
            title: t('billing.renewal.cancelTitle'),
            message: t('billing.renewal.cancelConfirm', { date: periodEnd }),
            confirmLabel: t('billing.renewal.cancel'),
            cancelLabel: t('billing.common.back'),
            variant: 'danger',
        });
        if (accepted) await run('renewal', () => setRenewal(params.bizId, true), t('billing.renewal.cancelled'));
    };

    const downgrade = async (plan: BillingPlan) => {
        const accepted = await confirm({
            title: t('billing.downgrade.title', { plan: planName(plan, t.locale) }),
            message: [
                t('billing.downgrade.confirm', { date: periodEnd }),
                ent?.usage && plan.max_active_staff !== null && ent.usage.active_staff > plan.max_active_staff
                    ? t('billing.terms.staffOver', { limit: String(plan.max_active_staff), count: String(ent.usage.active_staff) }) : '',
                ent?.usage && ent.usage.branches > plan.max_branches
                    ? t('billing.terms.branchesOver', { limit: String(plan.max_branches), count: String(ent.usage.branches) }) : '',
            ].filter(Boolean).join('\n\n'),
            confirmLabel: t('billing.downgrade.apply'),
            cancelLabel: t('billing.common.back'),
        });
        if (accepted) await run(`plan:${plan.code}`, () => setDowngrade(params.bizId, plan.code), t('billing.downgrade.done'));
    };

    const planAction = (plan: BillingPlan): PlanAction | null => {
        if (!launched || !data.can_manage) return null;
        const choice = planChoice(plan, ent, plans);
        if (choice === 'free') return null;
        if (choice === 'downgrade') {
            if (sub?.pending_plan_code === plan.code) return null;
            return { title: t('billing.plans.chooseNext'), onPress: () => void downgrade(plan), loading: busy === `plan:${plan.code}` };
        }
        const choose = () => navigation.navigate('ManageBillingChoose', { ...routeParams, planCode: plan.code, cycle });
        if (choice === 'current') return { title: t('billing.plans.renew'), onPress: choose };
        return { title: t('billing.plans.choose'), onPress: choose, variant: 'primary' };
    };

    const planNote = (plan: BillingPlan): string | null => {
        if (!launched) return null;
        if (sub?.pending_plan_code === plan.code) return t('billing.downgrade.pending', { date: periodEnd, plan: planName(plan, t.locale) });
        if (data.can_manage && plan.price_month_som <= 0 && (ent.status === 'active' || ent.status === 'past_due')) {
            return t('billing.plans.freeHint');
        }
        return null;
    };

    const badgeFor = (plan: BillingPlan) => {
        if (!launched) return null;
        if (isCurrentPlan(plan, ent)) return { label: t('billing.plans.current'), tone: 'success' as const };
        if (ent.status === 'trialing' && ent.plan?.code === plan.code) return { label: t('billing.plans.trial'), tone: 'accent' as const };
        return null;
    };

    const openInvoice = (invoiceId: string) => navigation.navigate('ManageBillingInvoice', { ...routeParams, invoiceId });

    return (
        <Screen refreshing={refreshing} onRefresh={refresh} testID="billing-screen">
            {launched ? (
                <CurrentPlan data={data} tz={tz} />
            ) : (
                <FeedbackBanner variant="info" title={t('billing.prelaunch.title')} message={t('billing.prelaunch.message')} />
            )}

            {launched && isOverLimit(ent) ? (
                <FeedbackBanner variant="warning" title={t('billing.over.title')} message={t('billing.over.message')} />
            ) : null}

            {launched && data.online_staff ? (
                <OnlineStaffSection
                    online={data.online_staff}
                    canManage={data.can_manage}
                    busy={busy !== null}
                    onSave={(ids) => void run('online-staff', () => setOnlineStaff(params.bizId, ids), t('billing.onlineStaff.saved'))}
                />
            ) : null}

            {launched && sub && (ent.status === 'active' || ent.status === 'past_due') ? (
                <Section title={t('billing.renewal.title')} gap={space.sm}>
                    <Card variant="plain" padding="md" style={styles.block}>
                        <Text style={styles.text} testID="billing-renewal-state">
                            {sub.cancel_at_period_end
                                ? t('billing.renewal.off', { date: periodEnd })
                                : t('billing.renewal.on')}
                        </Text>
                        {sub.pending_plan_code ? (
                            <Text style={styles.muted}>
                                {t('billing.downgrade.pending', { date: periodEnd, plan: planNameByCode(sub.pending_plan_code, plans, t) })}
                            </Text>
                        ) : null}
                        {data.can_cancel_renewal ? (
                            <Button
                                title={t(sub.cancel_at_period_end ? 'billing.renewal.resume' : 'billing.renewal.cancel')}
                                onPress={() => (sub.cancel_at_period_end
                                    ? void run('renewal', () => setRenewal(params.bizId, false), t('billing.renewal.resumed'))
                                    : void cancelRenewal())}
                                variant="outline"
                                size="sm"
                                loading={busy === 'renewal'}
                                testID="billing-renewal-toggle"
                            />
                        ) : null}
                        {data.can_manage && sub.pending_plan_code ? (
                            <Button
                                title={t('billing.downgrade.undo')}
                                onPress={() => void run('undo', () => setDowngrade(params.bizId, null), t('billing.downgrade.undone'))}
                                variant="ghost"
                                size="sm"
                                loading={busy === 'undo'}
                                testID="billing-downgrade-undo"
                            />
                        ) : null}
                    </Card>
                </Section>
            ) : null}

            {data.open_invoices?.length ? (
                <Section title={t('billing.openInvoice.title')} gap={space.sm}>
                    <ListGroup>
                        {data.open_invoices.map((invoice) => (
                            <InvoiceRow
                                key={invoice.id}
                                invoice={invoice}
                                view={invoiceView(invoice, data.payments ?? [])}
                                plans={plans}
                                tz={params.tz}
                                onPress={() => openInvoice(invoice.id)}
                            />
                        ))}
                    </ListGroup>
                </Section>
            ) : null}

            {launched ? (
                <Section title={t('billing.usage.title')} gap={space.sm}>
                    <Card variant="plain" padding="md" style={styles.usage}>
                        {usageRows(ent).map((row) => <UsageMeter key={row.key} row={row} tz={tz} />)}
                    </Card>
                    <Text style={styles.muted}>{t('billing.usage.note')}</Text>
                    {aiTrialNotes(data, t).map((note) => (
                        <Text key={note.key} style={styles.muted} testID={`billing-usage-ai-note-${note.key}`}>{note.text}</Text>
                    ))}
                </Section>
            ) : prelaunchRows.length > 0 ? (
                <Section title={t('billing.usage.prelaunchTitle')} gap={space.sm}>
                    <Card variant="plain" padding="md" style={styles.usage} testID="billing-prelaunch-usage">
                        {prelaunchRows.map((row) => <UsageMeter key={row.key} row={row} tz={tz} />)}
                    </Card>
                    {prelaunchRows.some((row) => row.key === 'whatsapp') ? <Text style={styles.muted} testID="billing-usage-whatsapp-note">{t('billing.usage.whatsappPrelaunchNote')}</Text> : null}
                </Section>
            ) : null}

            <Section title={t('billing.plans.title')} caption={t('billing.plans.includes')} gap={space.md}>
                <SegmentedTabs
                    tabs={[{ key: 'month', label: t('billing.plans.month') }, { key: 'year', label: t('billing.plans.year') }]}
                    value={cycle}
                    onChange={setCycle}
                    testID="billing-cycle"
                />
                {launched && !data.can_manage ? <Text style={styles.muted}>{t('billing.plans.ownerOnly')}</Text> : null}
                {plans.map((plan) => (
                    <PlanCard
                        key={plan.code}
                        plan={plan}
                        cycle={cycle}
                        badge={badgeFor(plan)}
                        action={planAction(plan)}
                        note={planNote(plan)}
                    />
                ))}
                {plans.some((plan) => aiPlanLines(plan, t).length > 0) ? (
                    <Text style={styles.muted} testID="billing-plans-ai-note">{t('billing.plans.aiNote')}</Text>
                ) : null}
            </Section>

            {launched ? (
                <ListGroup>
                    <ListRow
                        icon="receipt-outline"
                        title={t('billing.invoices.title')}
                        value={data.invoices?.length ? String(data.invoices.length) : undefined}
                        onPress={() => navigation.navigate('ManageBillingInvoices', routeParams)}
                        chevron
                        testID="billing-invoices-link"
                    />
                </ListGroup>
            ) : null}
        </Screen>
    );
}

/** The plan in force: name, status and what the status means now. */
/**
 * More active masters than the plan allows: the owner ticks who keeps online booking (at most the limit);
 * the others stay active for the desk. Without a choice the first added stay online.
 */
function OnlineStaffSection({ online, canManage, busy, onSave }: {
    online: OnlineStaff;
    canManage: boolean;
    busy: boolean;
    onSave: (ids: string[]) => void;
}) {
    const { t } = useLanguage();
    const [picked, setPicked] = useState<string[] | null>(null);
    const current = picked ?? online.staff.filter((row) => row.online).map((row) => row.id);
    const toggle = (id: string) => setPicked(current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
    return (
        <Section
            title={t('billing.onlineStaff.title')}
            caption={t('billing.onlineStaff.description', { limit: String(online.limit) })}
            gap={space.sm}
        >
            <Card variant="plain" padding="md" testID="billing-online-staff">
                {online.staff.map((row) => {
                    const checked = current.includes(row.id);
                    return (
                        <CheckboxRow
                            key={row.id}
                            label={row.full_name}
                            hint={row.online ? t('billing.onlineStaff.online') : t('billing.onlineStaff.deskOnly')}
                            checked={checked}
                            onChange={() => toggle(row.id)}
                            disabled={!canManage || busy || (!checked && current.length >= online.limit)}
                            testID={`online-staff-${row.id}`}
                        />
                    );
                })}
                <Text style={styles.muted}>{t('billing.onlineStaff.count', { count: String(current.length), limit: String(online.limit) })}</Text>
            </Card>
            {canManage ? (
                <Button
                    title={t('billing.onlineStaff.save')}
                    onPress={() => { onSave(current); setPicked(null); }}
                    disabled={busy || picked === null}
                    testID="online-staff-save"
                />
            ) : null}
        </Section>
    );
}

function CurrentPlan({ data, tz }: { data: BillingOverview; tz?: string | null }) {
    const { t } = useLanguage();
    const ent = data.entitlements;
    const sub = ent.subscription;
    const status = ent.status ?? 'free';
    const view = STATUS_VIEW[status];
    const name = ent.plan ? planName(ent.plan, t.locale) : t('billing.plan.start');

    let line: string;
    if (status === 'trialing') {
        const days = daysUntil(sub?.trial_ends_at);
        line = `${translatePlural(t, 'billing.current.trialDaysLeft', days)} · ${t('billing.current.until', { date: dateText(sub?.trial_ends_at, tz, t) })}`;
    } else if (status === 'active') {
        line = t('billing.current.activeUntil', { date: dateText(sub?.current_period_end, tz, t) });
    } else if (status === 'past_due') {
        line = t('billing.current.grace', { date: dateText(sub?.grace_ends_at, tz, t) });
    } else {
        line = t('billing.current.free');
    }

    return (
        <Card variant="accent" padding="md" style={styles.current} testID="billing-current">
            <Text style={styles.overline}>{t('billing.current.title')}</Text>
            <View style={styles.currentHead}>
                <Text style={styles.currentName} accessibilityRole="header">{name}</Text>
                <StatusPill label={t(view.key)} tone={view.tone} testID="billing-status" />
            </View>
            <Text style={styles.text} testID="billing-current-line">{line}</Text>
            {(status === 'active' || status === 'past_due') && sub?.billing_cycle ? (
                <Text style={styles.muted}>{t(sub.billing_cycle === 'year' ? 'billing.current.cycleYear' : 'billing.current.cycleMonth')}</Text>
            ) : null}
            {data.open_invoices?.[0] && status === 'past_due' ? (
                <Text style={styles.muted}>{t('billing.current.toPay', { amount: formatTyiyn(data.open_invoices[0].total_tyiyn, t) })}</Text>
            ) : null}
        </Card>
    );
}

const styles = StyleSheet.create({
    current: { gap: space.sm },
    currentHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
    currentName: { ...typeScale.title, color: colors.text.primary, flexShrink: 1 },
    overline: { ...typeScale.overline, color: colors.text.secondary },
    text: { ...typeScale.body, color: colors.text.primary },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    block: { gap: space.sm, alignItems: 'flex-start' },
    usage: { gap: space.lg },
});
