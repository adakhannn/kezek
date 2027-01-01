import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import Button from '../../../components/ui/Button';
import ErrorState from '../../../components/ui/ErrorState';
import Section from '../../../components/ui/Section';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import StatTile, { StatGrid } from '../../../components/ui/StatTile';
import { space } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { getErrorMessage } from '../../../lib/errors';
import type { RootStackParamList } from '../../../navigation/types';
import { certificateKeys, fetchCertificateFinance } from '../certificates/certificatesData';
import type { ManageRouteParams } from '../manageMenu';
import { formatMoney } from '../opsKit/money';
import { useBusinessSections } from '../sections/useBusinessSections';
import type { FinancePeriod } from './financeData';
import { financePeriodRange } from './payoutsData';

/** «Сертификаты» in Finance: what was sold, spent and given back in the period, and what the business still owes its guests. */
export default function FinanceCertificatesSection({ route, period, anchor, branchId }: { route: ManageRouteParams; period: FinancePeriod; anchor: string; branchId: string }) {
    const { t } = useLanguage();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const range = financePeriodRange(period, anchor);
    const query = useQuery({
        queryKey: certificateKeys.finance(route.bizId, range.dateFrom, range.dateTo, branchId),
        queryFn: () => fetchCertificateFinance(range, branchId),
        enabled: !!anchor,
        placeholderData: keepPreviousData,
    });
    const sells = useBusinessSections({ bizId: route.bizId }).acceptsNew('gift_certificates');
    const report = query.data;
    const empty = report && report.sales.count === 0 && report.refunds.count === 0 && report.used.count === 0 && report.advanceRemaining === 0 && report.expiredUnused === 0;
    // Nobody sells them here: no empty block. Money that exists is always shown.
    if (!sells && !query.error && (!report || empty)) return null;

    const money = (value: number) => formatMoney(value, t);
    const cash = (value: number) => `${t('finance.payment.cash')}: ${money(value)}`;
    return (
        <Section title={t('certificates.report.title')} caption={t('certificates.report.note')} gap={space.md} testID="finance-certificates">
            {query.error && !report ? (
                <ErrorState compact title={t('certificates.report.failed')} message={getErrorMessage(query.error, t('staff.checkConnection'), t)} onRetry={() => void query.refetch()} />
            ) : !report ? <SkeletonBlock height={84} radius={16} /> : (
                <StatGrid>
                    <StatTile icon="gift-outline" label={t('certificates.report.sales')} value={money(report.sales.total)} hint={report.sales.count ? cash(report.sales.cash) : undefined} testID="certificates-sales" />
                    <StatTile icon="checkmark-done-outline" label={t('certificates.report.used')} value={money(report.used.total)} testID="certificates-used" />
                    <StatTile icon="hourglass-outline" tone="accent" label={t('certificates.report.advance')} value={money(report.advanceRemaining)} testID="certificates-advance" />
                    {report.refunds.count > 0 ? <StatTile label={t('certificates.report.refunds')} value={money(report.refunds.total)} hint={cash(report.refunds.cash)} testID="certificates-refunds" /> : null}
                    {report.expiredUnused > 0 ? <StatTile label={t('certificates.report.expired')} value={money(report.expiredUnused)} tone="warning" /> : null}
                </StatGrid>
            )}
            <Button title={t('sections.financeOpen.openCertificates')} onPress={() => navigation.navigate('ManageGiftCertificates', route)} variant="outline" fullWidth />
        </Section>
    );
}
