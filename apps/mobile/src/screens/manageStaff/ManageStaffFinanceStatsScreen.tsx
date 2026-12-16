import { Fragment, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRoute, type RouteProp } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatInTimeZone } from 'date-fns-tz';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import PreliminaryStatsBlock from '../../components/PreliminaryStatsBlock';
import { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FormField from '../../components/ui/FormField';
import { KeyValueRow } from '../../components/ui/ListRow';
import MotionPressable from '../../components/ui/MotionPressable';
import Screen from '../../components/ui/Screen';
import ScreenIntro from '../../components/ui/ScreenIntro';
import Section from '../../components/ui/Section';
import { SkeletonCard, SkeletonList } from '../../components/ui/Skeleton';
import { StatGrid } from '../../components/ui/StatTile';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { translatePlural } from '../../i18n/plural';
import { rowBenefit, shiftLineNotes } from '../../lib/shiftLine';
import type { RootStackParamList } from '../../navigation/types';
import { formatHours, formatNumber } from '../../utils/format';
import { shortDateTime } from '../manage/opsKit/format';
import FinancePeriodPicker from '../manage/finance/FinancePeriodPicker';
import { financePeriodRange, payoutQueryKeys } from '../manage/finance/payoutsData';
import { FinanceOffNote, useFinanceOff } from '../manage/sections/FinanceOffNote';
import { useBusinessSections } from '../manage/sections/useBusinessSections';
import { todayInTz } from '../manage/opsKit/dates';
import { salonShareWithConsumables } from '../manage/opsKit/money';
import { fetchFinanceAuditLog, fetchFinanceStats, updateShiftHours } from './api';
import { usePlanErrorPrompt } from '../manage/billing/planErrors';
import { financeLoadErrorMessage, staffErrorMessage } from './errors';
import {
    formatAmount,
    formatShare,
    parseShiftHours,
    shiftEmployeeAmount,
    statsDateParam,
    statsSummary,
} from './financeView';
import { staffQueryKeys } from './queryKeys';
import StaffPayoutsSection from './StaffPayoutsSection';
import type { StaffFinanceStatsPeriod, StaffFinanceStatsShift } from './types';
import { Badge, StatTile, dmy, ui } from './ui';

const AUDIT_FIELDS: Record<string, MobileI18nKey> = {
    percent_master: 'manageStaff.finance.auditLog.field.percentMaster',
    percent_salon: 'manageStaff.finance.auditLog.field.percentSalon',
    hourly_rate: 'manageStaff.finance.auditLog.field.hourlyRate',
};

/** /dashboard/staff/[id]/finance/stats: money by day, month or year, the shift ledger and the settings audit. */
export default function ManageStaffFinanceStatsScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageStaffFinanceStats'>>();
    const { t, locale } = useLanguage();
    const queryClient = useQueryClient();
    const tz = resolveBusinessTimeZone(params.tz);
    // Opened from Finance, the report starts on the period shown there.
    const [period, setPeriod] = useState<StaffFinanceStatsPeriod>(params.period ?? 'day');
    const [date, setDate] = useState<string | null>(params.date ?? null);
    const [refreshing, setRefreshing] = useState(false);

    const stats = useQuery({
        queryKey: staffQueryKeys.stats(params.bizId, params.staffId, period, date),
        queryFn: () => fetchFinanceStats(params.bizId, params.staffId, period, date ? statsDateParam(period, date) : null),
    });
    const audit = useQuery({
        queryKey: staffQueryKeys.audit(params.bizId, params.staffId),
        queryFn: () => fetchFinanceAuditLog(params.bizId, params.staffId),
    });

    const money = (value: number) => t('manageStaff.finance.money', { amount: formatAmount(value, locale) });
    // Today in the business time zone until the server names the period: the picker and the payouts
    // block must not wait for (or disappear with) a failed stats request.
    const shownDate = date ?? stats.data?.dateFrom ?? todayInTz(params.tz);
    const stepping = stats.isFetching;
    const range = financePeriodRange(period, shownDate);
    const financeOff = useFinanceOff({ staffId: params.staffId, from: range.dateFrom, to: range.dateTo });
    const noAmounts = financeOff.off?.whole === true && (stats.data?.shifts.length ?? 0) === 0;
    // The owner looks at earlier periods while «Финансы» are off: nothing is changed here then.
    const readOnly = useBusinessSections({ bizId: params.bizId }).isOff('finance');
    // The payouts block has its own request; a reload of the screen reloads it too.
    const reloadPayouts = () => queryClient.invalidateQueries({ queryKey: payoutQueryKeys.business(params.bizId) });

    const refresh = async () => {
        setRefreshing(true);
        try { await Promise.all([stats.refetch(), audit.refetch(), reloadPayouts()]); } finally { setRefreshing(false); }
    };

    let body;
    if (stats.isLoading && !stats.data) {
        body = (
            <>
                <SkeletonCard lines={2} />
                <SkeletonCard lines={3} />
            </>
        );
    } else if (stats.error && !stats.data) {
        body = (
            <ErrorState
                title={t('manageStaff.finance.error.title')}
                message={financeLoadErrorMessage(stats.error, t('manageStaff.finance.loadError'), t)}
                retryLabel={t('manageStaff.finance.retry')}
                onRetry={() => void stats.refetch()}
            />
        );
    } else if (!stats.data) {
        body = (
            <EmptyState
                icon="stats-chart-outline"
                title={t('manageStaff.finance.empty.title')}
                message={t('manageStaff.finance.empty.description')}
                action={<Button title={t('manageStaff.finance.refresh')} onPress={() => void stats.refetch()} variant="outline" fullWidth />}
            />
        );
    } else {
        const data = stats.data;
        const summary = statsSummary(data);
        const flags = [
            summary.flags.lateMinutes !== null ? `${t('manageStaff.finance.flags.late')}: ${summary.flags.lateMinutes}` : null,
            summary.flags.guarantee !== null ? `${t('manageStaff.finance.flags.guarantee')}: ${money(summary.flags.guarantee)}` : null,
        ].filter((flag): flag is string => !!flag);
        body = (
            <>
                <StatGrid>
                    <StatTile label={t('manageStaff.finance.staffStats.turnover')} value={money(summary.turnover)}
                        hint={data.totalConsumables > 0 ? `${t('manageStaff.finance.staffStats.consumables')}: ${money(data.totalConsumables)}` : undefined} />
                    <StatTile label={t('manageStaff.finance.staffStats.toEmployee')} value={money(data.totalMaster)} tone="success"
                        hint={`${formatShare(data.totalMaster, summary.turnover, locale)} · ${t('manageStaff.finance.share.split')}`} />
                    <StatTile label={t('manageStaff.finance.staffStats.toBusiness')} value={money(data.totalSalon)} tone="accent"
                        hint={salonShareWithConsumables(data.totalSalon, data.totalConsumables, summary.turnover, t)
                            ?? `${formatShare(data.totalSalon, summary.turnover, locale)} · ${t('manageStaff.finance.share.split')}`} />
                    {summary.guaranteeUsed ? (
                        <StatTile label={t('finance.topup.owner')} value={money(summary.topup)} tone="warning"
                            hint={`${t('manageStaff.finance.guarantees.baseShare')}: ${money(data.totalBaseMasterShare)}`} />
                    ) : null}
                    {data.totalTips !== undefined ? (
                        <StatTile label={t('finance.tips')} value={money(data.totalTips)} hint={t('finance.tipHint')} />
                    ) : null}
                </StatGrid>

                <PreliminaryStatsBlock
                    preliminary={data.preliminary}
                    money={money}
                    masterLabel={t('manageStaff.finance.staffStats.toEmployee')}
                    salonLabel={t('manageStaff.finance.staffStats.toBusiness')}
                    owner
                />

                <Section
                    title={t('manageStaff.finance.operational.readout')}
                    right={<StatusPill label={t(flags.length > 0 ? 'manageStaff.finance.flags.reviewNeeded' : 'manageStaff.finance.flags.stable')} tone={flags.length > 0 ? 'warning' : 'success'} />}
                >
                    <View style={ui.card}>
                        <KeyValueRow label={t('manageStaff.finance.staffStats.shifts')} value={String(data.shiftsCount)} emphasis />
                        <Text style={styles.subtle}>
                            {t('manageStaff.finance.shifts.openCount', { count: String(data.openShiftsCount) })} · {t('manageStaff.finance.shifts.closedCount', { count: String(data.closedShiftsCount) })}
                        </Text>
                        <View style={ui.hairline} />
                        <KeyValueRow label={t('manageStaff.finance.staffStats.clients')} value={String(data.totalClients)} />
                        <KeyValueRow label={t('manageStaff.finance.staffStats.consumables')} value={money(data.totalConsumables)} />
                        <KeyValueRow label={t('manageStaff.finance.staffStats.late')} value={`${data.totalLateMinutes} ${t('manageStaff.finance.minutes')}`} />
                        {flags.length > 0 ? (
                            <View style={ui.wrap}>{flags.map((flag) => <Badge key={flag} label={flag} tone="warning" />)}</View>
                        ) : null}
                    </View>
                </Section>

                {data.shifts.length > 0 ? (
                    <Section
                        title={t('manageStaff.finance.staffStats.shiftsPeriod')}
                        right={<Badge label={translatePlural(t, 'manageStaff.shiftCount', data.shifts.length)} />}
                    >
                        {data.shifts.map((shift) => (
                            <ShiftCard key={shift.id} bizId={params.bizId} shift={shift} readOnly={readOnly} onHoursUpdated={() => stats.refetch()} />
                        ))}
                    </Section>
                ) : null}
            </>
        );
    }

    return (
        <Screen keyboard refreshing={refreshing} onRefresh={refresh} testID="manage-staff-finance-stats">
            {/* The header says "Статистика": one muted line names the person. */}
            {params.staffName ? <ScreenIntro>{params.staffName}</ScreenIntro> : null}

            {/* The same period picker as the master's own statistics: tabs, arrows, the calendar and a reload. */}
            <FinancePeriodPicker
                period={period}
                anchor={shownDate}
                loading={stepping}
                onPeriodChange={setPeriod}
                onAnchorChange={setDate}
                onRefresh={() => { void stats.refetch(); void reloadPayouts(); }}
            />

            <FinanceOffNote state={financeOff} />

            {noAmounts ? null : body}

            {/* Accrued, paid and «К выплате» of the same period, and «Записать выплату» (wave 2b). */}
            <StaffPayoutsSection bizId={params.bizId} staffId={params.staffId} period={period} date={shownDate} timeZone={params.tz} readOnly={readOnly} owed={params.payout} />

            <Section
                title={t('manageStaff.finance.auditLog.title')}
                caption={t('manageStaff.finance.auditLog.subtitle')}
                right={<Badge label={String(audit.data?.length ?? 0)} />}
            >
                {audit.isLoading ? <SkeletonList rows={2} avatar={false} /> : null}
                {audit.error ? (
                    <ErrorState
                        compact
                        title={t('manageStaff.finance.auditLog.loadErrorTitle')}
                        message={staffErrorMessage(audit.error, t('manageStaff.loadError'), t)}
                        onRetry={() => void audit.refetch()}
                    />
                ) : null}
                {audit.data && audit.data.length === 0 ? <Text style={ui.muted}>{t('manageStaff.finance.auditLog.empty')}</Text> : null}
                {audit.data && audit.data.length > 0 ? (
                    <View style={styles.list}>
                        {audit.data.map((entry, index) => (
                            <Fragment key={entry.id}>
                                {index > 0 ? <View style={ui.hairline} /> : null}
                                <View style={styles.audit}>
                                    <View style={styles.auditTop}>
                                        <Text style={[ui.strong, styles.name]} numberOfLines={1}>{entry.changed_by_name || t('manageStaff.finance.auditLog.unknownUser')}</Text>
                                        <Text style={ui.muted}>{shortDateTime(entry.changed_at, tz)}</Text>
                                    </View>
                                    {entry.field_changes.length > 0 ? entry.field_changes.map((change, changeIndex) => (
                                        <Text key={`${entry.id}-${changeIndex}`} style={ui.muted}>
                                            {AUDIT_FIELDS[change.field] ? t(AUDIT_FIELDS[change.field]) : change.field}: {change.old_value === null ? '—' : String(change.old_value)} → {change.new_value === null ? '—' : String(change.new_value)}
                                        </Text>
                                    )) : <Text style={ui.muted}>{entry.message || '—'}</Text>}
                                </View>
                            </Fragment>
                        ))}
                    </View>
                ) : null}
            </Section>
        </Screen>
    );
}

/** The website's StaffFinanceShiftCard: one shift's money, its clients and the hours correction. */
function ShiftCard({ bizId, shift, readOnly, onHoursUpdated }: { bizId: string; shift: StaffFinanceStatsShift; readOnly: boolean; onHoursUpdated: () => Promise<unknown> }) {
    const { t, locale } = useLanguage();
    const [expanded, setExpanded] = useState(shift.status === 'open');
    const [editing, setEditing] = useState(false);
    const [hours, setHours] = useState('');
    const [version, setVersion] = useState<{ id: string; revision: number } | null>(null);
    const [requiresReview, setRequiresReview] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const showPlanError = usePlanErrorPrompt({ bizId });
    const money = (value: number) => t('manageStaff.finance.money', { amount: formatAmount(value, locale) });
    const time = (iso: string | null) => (iso ? formatInTimeZone(new Date(iso), shift.timezone, 'HH:mm') : null);
    const opened = time(shift.opened_at);
    const closed = time(shift.closed_at);

    const startEdit = () => {
        const current = shift.hours_worked ?? 0;
        // «7,5» as the person writes it (parseShiftHours takes a comma or a dot).
        setHours(formatNumber(Number.isFinite(current) ? current : 0, locale, 2).replace(/\s/g, ''));
        setVersion({ id: shift.id, revision: shift.ledger_revision });
        setRequiresReview(false);
        setError(null);
        setEditing((value) => !value);
    };

    const save = async () => {
        if (saving || requiresReview || !version) return;
        const parsed = parseShiftHours(hours, shift.day_hours);
        if (!parsed.ok) { setError(t('manageStaff.finance.staffStats.editHoursInvalid')); return; }
        setError(null);
        setSaving(true);
        try {
            await updateShiftHours(bizId, version.id, parsed.hours, version.revision);
            setEditing(false);
            await onHoursUpdated();
        } catch (cause) {
            // Closed shift hours need the finance section of the plan (403 plan_feature_required).
            if (showPlanError(cause)) { setEditing(false); return; }
            // Any failure (stale revision, unknown outcome) needs a reload before another try.
            setRequiresReview(true);
            setError(staffErrorMessage(cause, t('manageStaff.finance.staffStats.editHoursError'), t));
        } finally {
            setSaving(false);
        }
    };

    return (
        <View style={styles.shift}>
            <MotionPressable
                onPress={() => setExpanded((value) => !value)}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                accessibilityLabel={`${dmy(shift.shift_date)}, ${t('manageStaff.finance.staffStats.turnover')} ${money(shift.total_amount)}`}
                style={styles.shiftHeader}
            >
                <View style={styles.flex}>
                    <View style={styles.shiftTop}>
                        <Text style={styles.shiftDate}>{dmy(shift.shift_date)}</Text>
                        <StatusPill
                            label={t(shift.status === 'open' ? 'manageStaff.finance.staffStats.status.open' : 'manageStaff.finance.staffStats.status.closed')}
                            tone={shift.status === 'open' ? 'success' : 'neutral'}
                        />
                    </View>
                    <Text style={ui.muted}>
                        {translatePlural(t, 'manageStaff.clientCount', shift.items.length)}
                        {' · '}
                        {opened ? `${t('manageStaff.finance.staffStats.openedAt')}: ${opened}` : t('manageStaff.finance.shift.noOpenTime')}
                        {closed ? ` · ${t('manageStaff.finance.shift.closedAt')}: ${closed}` : ''}
                    </Text>
                    {shift.auto_closed ? <Text style={styles.warning}>{t('finance.autoClosed')}</Text> : null}
                    {/* The big figure is the turnover (services only, docs/FINANCE_RULES.md); consumables are a line below. */}
                    <Text style={ui.muted}>{t('manageStaff.finance.staffStats.turnover')}</Text>
                    <Text style={styles.shiftTotal}>{money(shift.total_amount)}</Text>
                    <View style={styles.shiftSplit}>
                        <Text style={styles.success}>{t('manageStaff.finance.staffStats.toEmployee')}: {money(shiftEmployeeAmount(shift))}</Text>
                        <Text style={styles.accent}>{t('manageStaff.finance.staffStats.toBusiness')}: {money(shift.salon_share)}</Text>
                        {shift.consumables_amount > 0 ? (
                            <Text style={ui.muted}>{t('manageStaff.finance.staffStats.consumables')}: {money(shift.consumables_amount)}</Text>
                        ) : null}
                        {(shift.topup_amount ?? 0) > 0 ? (
                            <Text style={ui.muted}>{t('finance.topup.owner')}: {money(shift.topup_amount ?? 0)}</Text>
                        ) : null}
                        {(shift.tips_amount ?? 0) > 0 ? (
                            <Text style={ui.muted}>{t('finance.tipLine', { amount: money(shift.tips_amount ?? 0) })}</Text>
                        ) : null}
                    </View>
                </View>
                <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.text.tertiary} />
            </MotionPressable>
            {expanded ? (
                <View style={styles.expanded}>
                    <View style={ui.hairline} />
                    <KeyValueRow label={t('manageStaff.finance.staffStats.baseShare')} value={money(shift.base_master_share ?? shift.master_share)} />
                    {shift.guaranteed_amount > 0 ? (
                        <KeyValueRow label={t('manageStaff.finance.staffStats.guaranteedAmount')} value={money(shift.guaranteed_amount)} />
                    ) : null}
                    <KeyValueRow label={t('manageStaff.finance.staffStats.hours')} value={shift.hours_worked != null ? t('staff.hours', { hours: formatHours(shift.hours_worked, locale) }) : '—'} />
                    {!readOnly && (shift.status === 'closed' || editing) ? (
                        <View style={ui.gap}>
                            {!editing ? (
                                <Button title={t('manageStaff.finance.staffStats.editHours')} onPress={startEdit}
                                    disabled={saving || !Number.isSafeInteger(shift.ledger_revision)} variant="outline" size="sm"
                                    leadingIcon={<Ionicons name="create-outline" size={16} color={colors.text.primary} />} />
                            ) : null}
                            {editing ? (
                                <>
                                    <FormField
                                        value={hours}
                                        onChangeText={setHours}
                                        keyboardType="decimal-pad"
                                        accessibilityLabel={t('manageStaff.finance.staffStats.editHoursPrompt')}
                                        label={t('manageStaff.finance.staffStats.editHoursPrompt')}
                                        editable={!saving && !requiresReview}
                                        error={error ?? undefined}
                                        containerStyle={styles.field}
                                    />
                                    <View style={styles.formActions}>
                                        <Button title={t('manageStaff.common.cancel')} onPress={() => { setEditing(false); setRequiresReview(false); setError(null); }} disabled={saving} variant="ghost" size="sm" style={styles.secondary} />
                                        <Button title={t(saving ? 'manageStaff.finance.loading' : 'manageStaff.common.save')} onPress={() => void save()} disabled={saving || requiresReview} variant="secondary" size="sm" style={styles.primary} />
                                    </View>
                                </>
                            ) : null}
                            {requiresReview ? (
                                <Button
                                    title={t('manageStaff.finance.staffStats.discardHoursReload')}
                                    onPress={async () => { await onHoursUpdated(); setEditing(false); setRequiresReview(false); setError(null); }}
                                    disabled={saving}
                                    variant="ghost"
                                    size="sm"
                                />
                            ) : null}
                            {error && !editing ? <Text style={styles.danger}>{error}</Text> : null}
                        </View>
                    ) : null}
                    <View style={ui.hairline} />
                    {shift.items.length === 0 ? (
                        <Text style={ui.muted}>{t('manageStaff.finance.staffStats.noClients')}</Text>
                    ) : shift.items.map((item, index) => (
                        <Fragment key={item.id}>
                            {index > 0 ? <View style={ui.hairline} /> : null}
                            <View style={styles.item}>
                                <View style={styles.itemTop}>
                                    <Text style={[ui.strong, styles.name]} numberOfLines={1}>{item.client_name || t('manageStaff.finance.staffStats.clientNotSpecified')}</Text>
                                    <Text style={ui.strong}>{money(item.service_amount)}</Text>
                                </View>
                                <Text style={ui.muted}>{item.service_name || '—'}</Text>
                                {shiftLineNotes({ paymentMethod: item.payment_method, tipAmount: item.tip_amount, discountAmount: item.discount_amount, discountSource: (item as { discount_source?: unknown }).discount_source, serviceAmount: item.service_amount, ...rowBenefit(item) }, money, t).map((note) => (
                                    <Text key={note} style={ui.muted}>{note}</Text>
                                ))}
                                <Text style={ui.muted}>
                                    {t('manageStaff.finance.staffStats.consumables')}: {money(item.consumables_amount)}
                                    {item.created_at ? ` · ${t('manageStaff.finance.staffStats.createdAt')}: ${time(item.created_at)}` : ''}
                                </Text>
                            </View>
                        </Fragment>
                    ))}
                </View>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    subtle: { ...typeScale.caption, color: colors.text.tertiary, marginTop: -space.xs },
    flex: { flex: 1, gap: space.xs },
    list: { backgroundColor: colors.surface.card, borderRadius: radii.lg, paddingHorizontal: space.lg },
    audit: { paddingVertical: space.md, gap: space.xxs },
    auditTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
    shift: { backgroundColor: colors.surface.card, borderRadius: radii.lg, padding: space.lg, gap: space.md },
    shiftHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
    shiftTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    shiftDate: { ...typeScale.headline, color: colors.text.primary },
    shiftTotal: { ...typeScale.metric, color: colors.text.primary },
    shiftSplit: { gap: space.xxs },
    success: { ...typeScale.caption, color: colors.tone.success.fg },
    accent: { ...typeScale.caption, color: colors.tone.accent.fg },
    danger: { ...typeScale.caption, color: colors.tone.danger.fg },
    warning: { ...typeScale.caption, color: colors.tone.warning.fg },
    expanded: { gap: space.sm },
    field: { marginBottom: 0 },
    formActions: { flexDirection: 'row', gap: space.md },
    secondary: { flex: 1 },
    primary: { flex: 2 },
    item: { paddingVertical: space.sm, gap: space.xxs },
    /** A long name is cut with «…»; the amount or the date beside it stays on the screen. */
    name: { flexShrink: 1 },
    itemTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
});
