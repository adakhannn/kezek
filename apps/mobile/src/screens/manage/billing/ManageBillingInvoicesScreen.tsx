import { useState } from 'react';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import EmptyState from '../../../components/ui/EmptyState';
import { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import { billingKeys, fetchBillingOverview, invoiceView } from './billingData';
import { InvoiceRow } from './billingUi';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageBillingInvoices'>;

/** The business's invoices, newest first (the last 24 of GET /api/dashboard/billing). */
export default function ManageBillingInvoicesScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageBillingInvoices'>>();
    const { t } = useLanguage();
    const [refreshing, setRefreshing] = useState(false);
    const query = useQuery({ queryKey: billingKeys.overview(params.bizId), queryFn: () => fetchBillingOverview(params.bizId) });

    if (query.isLoading) return <ScreenSkeleton testID="billing-invoices-loading" />;
    if (query.error || !query.data) return <LoadError screen title={t('billing.error.load')} onRetry={() => void query.refetch()} />;

    const refresh = async () => {
        setRefreshing(true);
        try { await query.refetch(); } finally { setRefreshing(false); }
    };
    const invoices = query.data.invoices ?? [];
    const payments = query.data.payments ?? [];

    return (
        <Screen refreshing={refreshing} onRefresh={refresh} testID="billing-invoices-screen">
            {invoices.length === 0 ? (
                <EmptyState icon="receipt-outline" title={t('billing.invoices.empty')} message={t('billing.invoices.emptyHint')} />
            ) : (
                <ListGroup>
                    {invoices.map((invoice) => (
                        <InvoiceRow
                            key={invoice.id}
                            invoice={invoice}
                            view={invoiceView(invoice, payments)}
                            plans={query.data.plans ?? []}
                            tz={params.tz}
                            onPress={() => navigation.navigate('ManageBillingInvoice', {
                                bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null, invoiceId: invoice.id,
                            })}
                        />
                    ))}
                </ListGroup>
            )}
        </Screen>
    );
}
