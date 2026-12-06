import { StyleSheet, Text, View } from 'react-native';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import Avatar from '../../../components/ui/Avatar';
import { StatusPill } from '../../../components/ui/Badge';
import EmptyState from '../../../components/ui/EmptyState';
import ErrorState from '../../../components/ui/ErrorState';
import ListRow from '../../../components/ui/ListRow';
import Section from '../../../components/ui/Section';
import { SkeletonList } from '../../../components/ui/Skeleton';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { getErrorMessage } from '../../../lib/errors';
import { formatMoney } from '../opsKit/money';
import type { FinancePeriod } from './financeData';
import { fetchBusinessPayouts, financePeriodRange, payoutQueryKeys, type BusinessPayoutRow } from './payoutsData';

/**
 * «Выплаты мастерам» in Finance (the website's FinancePayoutsSection): per master, accrued, paid and
 * «К выплате» of the shown period. A row opens the master's statistics, where a payout is recorded.
 */
export default function FinancePayoutsSection({ bizId, period, anchor, branchId, onOpenStaff }: {
    bizId: string;
    period: FinancePeriod;
    /** The shown day anchor (YYYY-MM-DD); '' until the server named the period. */
    anchor: string;
    branchId: string;
    onOpenStaff: (row: BusinessPayoutRow) => void;
}) {
    const { t } = useLanguage();
    const range = financePeriodRange(period, anchor);
    const query = useQuery({
        queryKey: payoutQueryKeys.all(bizId, range.dateFrom, range.dateTo, branchId),
        queryFn: () => fetchBusinessPayouts(range, branchId),
        enabled: !!anchor,
        placeholderData: keepPreviousData,
    });
    const money = (value: number) => formatMoney(value, t);
    const rows = query.data ?? [];

    return (
        <Section title={t('finance.payouts.title')} caption={t('finance.payouts.description')} testID="finance-payouts">
            {query.isLoading && !query.data ? (
                <SkeletonList rows={2} />
            ) : query.error && !query.data ? (
                <ErrorState
                    compact
                    title={t('finance.payouts.failed')}
                    message={getErrorMessage(query.error, t('staff.checkConnection'), t)}
                    onRetry={() => void query.refetch()}
                />
            ) : rows.length === 0 ? (
                <EmptyState compact icon="wallet-outline" title={t('finance.payouts.empty')} />
            ) : (
                rows.map((row) => (
                    <View key={row.staffId} style={styles.item}>
                        <ListRow
                            leading={<Avatar name={row.staffName} size={40} />}
                            title={row.staffName}
                            subtitle={row.openShifts > 0 ? t('finance.payouts.openShifts') : undefined}
                            subtitleNumberOfLines={2}
                            trailing={!row.isActive ? <StatusPill label={t('finance.payouts.inactive')} tone="neutral" /> : undefined}
                            onPress={() => onOpenStaff(row)}
                            accessibilityHint={t('finance.payouts.record')}
                            testID={`finance-payouts-${row.staffId}`}
                        />
                        <View style={styles.mini}>
                            {[
                                { label: t('finance.payouts.accrued'), value: money(row.accrued), strong: false },
                                { label: t('finance.payouts.paid'), value: money(row.paid), strong: false },
                                { label: t('finance.payouts.toPay'), value: money(row.outstanding), strong: true },
                            ].map((cell) => (
                                <View key={cell.label} style={styles.cell} accessible accessibilityLabel={`${cell.label}: ${cell.value}`}>
                                    <Text style={styles.cellLabel} numberOfLines={1}>{cell.label}</Text>
                                    <Text
                                        style={[styles.cellValue, cell.strong && row.outstanding > 0 ? styles.toPay : null]}
                                        numberOfLines={1}
                                        adjustsFontSizeToFit
                                        minimumFontScale={0.8}
                                    >
                                        {cell.value}
                                    </Text>
                                </View>
                            ))}
                        </View>
                    </View>
                ))
            )}
        </Section>
    );
}

const styles = StyleSheet.create({
    item: { backgroundColor: colors.surface.card, borderRadius: radii.lg, paddingHorizontal: space.lg, paddingBottom: space.md },
    mini: {
        flexDirection: 'row',
        gap: space.sm,
        paddingTop: space.md,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
    cell: { flex: 1, minWidth: 0, gap: space.xxs },
    cellLabel: { ...typeScale.caption, color: colors.text.secondary },
    cellValue: { ...typeScale.bodyStrong, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    toPay: { color: colors.tone.success.fg },
});
