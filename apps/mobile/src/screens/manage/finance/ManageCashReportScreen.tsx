import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRoute, type RouteProp } from '@react-navigation/native';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import { DateNavigator } from '../../../components/ui/DateTimeFields';
import EmptyState from '../../../components/ui/EmptyState';
import ErrorState from '../../../components/ui/ErrorState';
import { KeyValueRow } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { addDaysToDate } from '../opsKit/dates';
import { useCurrentBusinessReady } from '../opsKit/format';
import { formatMoney } from '../opsKit/money';
import { FinanceOffNote, useFinanceOff } from '../sections/FinanceOffNote';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import { fetchCashReport, type CashReportBranch } from './financeData';

/** A branch has a day to show: shift lines, package sales or refunds, cash payouts or payout corrections. */
const hasDay = (branch: CashReportBranch) =>
    branch.linesCount > 0 || branch.packageSales > 0 || branch.packageRefunds !== 0 || branch.cashPayouts !== 0 || branch.cashCorrections !== 0
    || branch.certificateSales > 0 || branch.certificateRefunds !== 0;

/**
 * «Касса за день» (the website's daily cash on /dashboard/finance): per branch, how clients paid a
 * day's shift lines and how much cash should be in the register. Open shifts count too and are marked
 * preliminary. The CSV export of all lines stays on the website.
 */
export default function ManageCashReportScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageCashReport'>>();
    const { t } = useLanguage();
    const business = useCurrentBusinessReady(params.bizId);
    // null: today of the business, as the server decides.
    const [date, setDate] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const query = useQuery({
        queryKey: ['manage-cash-report', params.bizId, date],
        queryFn: () => fetchCashReport(date),
        enabled: business.ready,
        placeholderData: keepPreviousData,
    });

    const cashDay = date ?? query.data?.date ?? '';
    const financeOff = useFinanceOff({ bizId: params.bizId, from: cashDay, to: cashDay });

    if (business.error) return <LoadError screen title={t('manager.manage.selectError')} onRetry={business.retry} />;
    if (!business.ready || (query.isLoading && !query.data)) return <ScreenSkeleton testID="manage-cash-report-loading" />;

    const report = query.data;
    const shownDate = date ?? report?.date ?? '';
    const branches = report?.branches ?? [];
    const unassigned = report?.unassignedPackageSales ?? { total: 0, cash: 0, count: 0 };
    // A newer server lists sales without a branch inside the «Без филиала» entry; the old line is for older answers.
    const showUnassigned = unassigned.count > 0 && !branches.some((branch) => branch.branchId === null);
    const hasLines = branches.some(hasDay) || showUnassigned;
    const onRefresh = async () => {
        setRefreshing(true);
        try { await query.refetch(); } finally { setRefreshing(false); }
    };

    return (
        <Screen refreshing={refreshing} onRefresh={onRefresh} testID="manage-cash-report">
            <ScreenIntro>{params.bizName || t('ops.home.defaultBizName')}</ScreenIntro>

            <Section caption={t('finance.cash.description')} gap={space.md}>
                {shownDate ? (
                    <DateNavigator
                        value={shownDate}
                        onChange={setDate}
                        timeZone={params.tz}
                        disabled={query.isFetching}
                        testID="cash-report-date"
                    />
                ) : null}
            </Section>

            <FinanceOffNote state={financeOff} />

            {query.error && !query.isFetching ? (
                <ErrorState
                    title={t('finance.cash.failed')}
                    message={t('staff.checkConnection')}
                    onRetry={() => void query.refetch()}
                />
            ) : !hasLines && financeOff.off?.whole ? null : !hasLines ? (
                <EmptyState
                    icon="cash-outline"
                    title={t('finance.cash.empty')}
                    message={t('finance.cash.emptyHint')}
                    action={shownDate ? (
                        <Button title={t('finance.cash.previousDay')} variant="outline" onPress={() => setDate(addDaysToDate(shownDate, -1))} fullWidth />
                    ) : undefined}
                />
            ) : (
                <View style={[styles.list, { opacity: query.isPlaceholderData ? 0.6 : 1 }]}>
                    {branches.filter(hasDay).map((branch) => (
                        <BranchCash key={branch.branchId ?? 'no-branch'} branch={branch} />
                    ))}
                    {showUnassigned ? (
                        <Text style={styles.muted} testID="cash-unassigned-package-sales">
                            {t('finance.cash.unassignedPackageSales', { amount: formatMoney(unassigned.total, t), cash: formatMoney(unassigned.cash, t) })}
                        </Text>
                    ) : null}
                </View>
            )}

            <Text style={styles.note} testID="cash-report-export-hint">{t('finance.cash.exportHint')}</Text>
        </Screen>
    );
}

function BranchCash({ branch }: { branch: CashReportBranch }) {
    const { t } = useLanguage();
    const money = (value: number) => formatMoney(value, t);
    // A newer server splits tips by how they were paid (docs/FINANCE_RULES.md); an older one sends the total only.
    const splitTips = branch.tipsCash !== null || branch.tipsNonCash !== null;
    const tipsCash = branch.tipsCash ?? 0;
    const tipsNonCash = branch.tipsNonCash ?? 0;
    return (
        <Card variant="plain" padding="md" style={styles.card} testID={`cash-branch-${branch.branchId ?? 'none'}`}>
            <View style={styles.head}>
                <Text style={styles.branch} accessibilityRole="header" numberOfLines={2}>{branch.branchName ?? t('finance.cash.noBranch')}</Text>
                {branch.openShifts > 0 ? <StatusPill label={t('finance.preliminary')} tone="warning" /> : null}
            </View>
            {branch.openShifts > 0 ? (
                <Text style={styles.warning}>{t('finance.cash.openShifts', { count: String(branch.openShifts) })}</Text>
            ) : null}
            <Text style={styles.muted}>{t('finance.cash.lines', { count: String(branch.linesCount) })}</Text>
            <View>
                <KeyValueRow label={t('finance.payment.cash')} value={money(branch.cash)} />
                <KeyValueRow label={t('finance.cash.nonCash')} value={money(branch.nonCash)} />
                {/* Card and transfer tips came in with their line: inside «Безналичные», accrued to the master. */}
                {tipsNonCash > 0 ? (
                    <KeyValueRow label={t('finance.cash.tipsNonCash')} value={money(tipsNonCash)} testID={`cash-tips-non-cash-${branch.branchId ?? 'none'}`} />
                ) : null}
                {branch.packageVisits > 0 || branch.packageAmount > 0 ? (
                    <KeyValueRow
                        label={t('finance.cash.packages')}
                        value={`${money(branch.packageAmount)} · ${t('finance.cash.packageVisits', { count: String(branch.packageVisits) })}`}
                    />
                ) : null}
                {/* A prepayment sold that day: not service turnover; its cash is in the register. */}
                {branch.packageSales > 0 ? (
                    <KeyValueRow
                        label={t('finance.cash.packageSales')}
                        value={t('finance.cash.packageSalesValue', { amount: money(branch.packageSales), cash: money(branch.packageSalesCash) })}
                        testID={`cash-package-sales-${branch.branchId ?? 'none'}`}
                    />
                ) : null}
                {/* A cancelled package refunded that day (the website's line): its cash part is taken off «Ожидается в кассе». */}
                {branch.packageRefunds !== 0 ? (
                    <KeyValueRow
                        label={t('finance.cash.packageRefunds')}
                        value={money(branch.packageRefunds)}
                        testID={`cash-package-refunds-${branch.branchId ?? 'none'}`}
                    />
                ) : null}
                {/* Gift certificates: what they paid is in no method above; a sale and a refund are in «Ожидается в кассе» when in cash. */}
                {([['line', branch.certificateAmount], ['sales', branch.certificateSales], ['refunds', branch.certificateRefunds]] as const).map(([name, amount]) => (amount !== 0 ? (
                    <KeyValueRow key={name} label={t(`certificates.report.cash.${name}`)} value={money(amount)} testID={`cash-certificate-${name}-${branch.branchId ?? 'none'}`} />
                ) : null))}
                {branch.cashPayouts !== 0 ? (
                    <KeyValueRow label={t('finance.cash.payouts')} value={money(branch.cashPayouts)} />
                ) : null}
                <KeyValueRow label={t('finance.cash.expected')} value={money(branch.expectedCash)} emphasis tone={branch.expectedCash < 0 ? 'warning' : 'success'} />
            </View>
            {branch.packageRefunds !== 0 ? (
                <Text style={styles.muted} testID={`cash-package-refunds-hint-${branch.branchId ?? 'none'}`}>
                    {t('finance.cash.packageRefundsHint', { cash: money(branch.packageRefundsCash) })}
                </Text>
            ) : null}
            {/* Cash tips the master took on the spot: neither in the register nor accrued. */}
            {splitTips && tipsCash > 0 ? (
                <Text style={styles.muted} testID={`cash-tips-cash-${branch.branchId ?? 'none'}`}>{t('finance.cash.tipsCashLine', { amount: money(tipsCash) })}</Text>
            ) : null}
            {/* An older server sends only the total: no claim about the register, that depends on how each tip was paid. */}
            {!splitTips && branch.tips > 0 ? (
                <Text style={styles.muted}>{t('finance.cash.tipsLine', { amount: money(branch.tips) })}</Text>
            ) : null}
            {/* Cash payout corrections: their own line, outside «Ожидается в кассе». */}
            {branch.cashCorrections !== 0 ? (
                <Text style={styles.muted} testID={`cash-corrections-${branch.branchId ?? 'none'}`}>{t('finance.cash.correctionsLine', { amount: money(branch.cashCorrections) })}</Text>
            ) : null}
        </Card>
    );
}

const styles = StyleSheet.create({
    list: { gap: space.md },
    card: { gap: space.sm },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
    branch: { ...typeScale.headline, color: colors.text.primary, flex: 1 },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    warning: { ...typeScale.caption, color: colors.tone.warning.fg },
    note: { ...typeScale.caption, color: colors.text.tertiary },
});
