import { StyleSheet, Text } from 'react-native';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import ErrorState from '../../components/ui/ErrorState';
import Section from '../../components/ui/Section';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import StatTile, { StatGrid } from '../../components/ui/StatTile';
import { colors } from '../../constants/colors';
import { typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import PayoutList from '../manage/finance/PayoutList';
import { fetchMyPayouts, financePeriodRange } from '../manage/finance/payoutsData';
import type { FinancePeriod } from '../manage/finance/financeData';
import { formatMoney } from '../manage/opsKit/money';

/**
 * «Выплачено» and «К выплате» of the signed-in master for the shown day, month or year, and the
 * payout records of that period (GET /api/staff/payouts). «К выплате» is everything earned minus
 * everything paid up to the end of the period, as on the website's /staff/finance.
 */
export default function MyPayoutsSection({ staffId, period, date, timeZone }: {
    staffId: string;
    period: FinancePeriod;
    /** The shown day anchor (YYYY-MM-DD). */
    date: string;
    timeZone?: string | null;
}) {
    const { t } = useLanguage();
    const range = financePeriodRange(period, date);
    const query = useQuery({
        queryKey: ['staff-payouts', staffId, range.dateFrom, range.dateTo],
        queryFn: () => fetchMyPayouts(staffId, range),
        enabled: !!staffId && !!date,
        placeholderData: keepPreviousData,
    });
    const money = (value: number) => formatMoney(value, t);
    const report = query.data;

    return (
        <Section title={t('finance.payouts.mine')} caption={t('finance.payouts.mineHint')} testID="my-payouts">
            {query.isLoading && !report ? (
                <StatGrid>
                    <SkeletonBlock height={84} radius={16} />
                    <SkeletonBlock height={84} radius={16} />
                </StatGrid>
            ) : query.error && !report ? (
                <ErrorState compact title={t('finance.payouts.failed')} message={t('staff.checkConnection')} onRetry={() => void query.refetch()} />
            ) : report ? (
                <>
                    <StatGrid>
                        <StatTile label={t('finance.payouts.paid')} value={money(report.totals.paid)} icon="checkmark-done-outline" testID="my-payouts-paid" />
                        <StatTile
                            label={t('finance.payouts.toPay')}
                            value={money(report.totals.outstanding)}
                            icon="wallet-outline"
                            tone={report.totals.outstanding > 0 ? 'success' : undefined}
                            testID="my-payouts-to-pay"
                        />
                    </StatGrid>
                    {report.totals.openShifts > 0 ? <Text style={styles.note}>{t('finance.payouts.openShifts')}</Text> : null}
                    <Text style={styles.overline} accessibilityRole="header">{t('finance.payouts.history')}</Text>
                    <PayoutList payouts={report.payouts} timeZone={timeZone} testID="my-payouts-list" />
                </>
            ) : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    note: { ...typeScale.caption, color: colors.tone.warning.fg },
    overline: { ...typeScale.overline, color: colors.text.tertiary },
});
