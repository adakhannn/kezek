import { useState } from 'react';
import { Image, Linking, Share, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import ActionBar from '../../../components/ui/ActionBar';
import { StatusPill } from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import ListRow, { KeyValueRow, ListGroup } from '../../../components/ui/ListRow';
import QrCode from '../../../components/ui/QrCode';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage, type MobileI18nKey, type Translate } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { dayLabel } from '../opsKit/format';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import {
    billingKeys,
    canReport,
    fetchInvoice,
    formatTyiyn,
    invoiceView,
    lastRejection,
    paymentPurpose,
    planName,
    planNameByCode,
    qrSource,
    type InvoiceDetail,
    type Payment,
    type PaymentInstructions,
    type TaxLine,
} from './billingData';
import { dateText, INVOICE_VIEW } from './billingUi';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageBillingInvoice'>;

const KIND_KEYS: Record<string, MobileI18nKey> = {
    new: 'billing.invoice.kind.new',
    renewal: 'billing.invoice.kind.renewal',
    upgrade: 'billing.invoice.kind.upgrade',
};

const PAYMENT_STATUS: Record<Payment['status'], { key: MobileI18nKey; tone: 'info' | 'success' | 'danger' }> = {
    pending: { key: 'billing.paymentStatus.pending', tone: 'info' },
    confirmed: { key: 'billing.paymentStatus.confirmed', tone: 'success' },
    rejected: { key: 'billing.paymentStatus.rejected', tone: 'danger' },
};

const METHOD_KEYS: Record<Payment['method'], MobileI18nKey> = {
    qr: 'billing.method.qr',
    bank_transfer: 'billing.method.bank_transfer',
    card: 'billing.method.card',
};

/** «В том числе НДС 12 % — 104,29 сом, НсП 2 % — 17,38 сом» or «НДС не облагается». */
export function taxText(tax: TaxLine | null | undefined, t: Translate): string {
    if (tax?.mode !== 'vat_included') return t('billing.terms.taxNone');
    return t('billing.invoice.taxVat', {
        vat: tax.vat_percent ?? 0,
        vatAmount: formatTyiyn(tax.vat_tyiyn ?? 0, t),
        st: tax.sales_tax_percent ?? 0,
        stAmount: formatTyiyn(tax.sales_tax_tyiyn ?? 0, t),
    });
}

/** The seller's details as plain lines for the share sheet («Скопировать»). */
export function instructionsText(instructions: PaymentInstructions, t: Translate): string {
    const lines: [MobileI18nKey, string | null][] = [
        ['billing.pay.recipient', instructions.name],
        ['billing.pay.inn', instructions.inn],
        ['billing.pay.bank', instructions.bank_name],
        ['billing.pay.bik', instructions.bik],
        ['billing.pay.account', instructions.account],
        ['billing.pay.address', instructions.address],
    ];
    return lines.filter(([, value]) => value).map(([key, value]) => `${t(key)}: ${value}`).join('\n');
}

/**
 * An invoice of the business (GET /api/dashboard/billing/invoices/[id]): number, amount, period,
 * the seller's payment details with the QR, the payment purpose, the status, the reported payments
 * and «Я оплатил» while it is open.
 */
export default function ManageBillingInvoiceScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageBillingInvoice'>>();
    const { t } = useLanguage();
    const [refreshing, setRefreshing] = useState(false);
    const query = useQuery({
        queryKey: billingKeys.invoice(params.bizId, params.invoiceId),
        queryFn: () => fetchInvoice(params.bizId, params.invoiceId),
    });

    if (query.isLoading) return <ScreenSkeleton testID="billing-invoice-loading" />;
    if (query.error || !query.data) return <LoadError screen title={t('billing.invoice.loadError')} onRetry={() => void query.refetch()} />;

    const refresh = async () => {
        setRefreshing(true);
        try { await query.refetch(); } finally { setRefreshing(false); }
    };
    const { invoice } = query.data;
    const view = invoiceView(invoice, query.data.payments);
    const reportable = canReport(view);
    const routeParams = { bizId: params.bizId, bizName: params.bizName, tz: params.tz ?? null };

    return (
        <Screen
            refreshing={refreshing}
            onRefresh={refresh}
            testID="billing-invoice-screen"
            footer={reportable ? (
                <ActionBar
                    primary={{
                        title: t('billing.invoice.report'),
                        onPress: () => navigation.navigate('ManageBillingReport', { ...routeParams, invoiceId: invoice.id }),
                        testID: 'billing-report-open',
                    }}
                />
            ) : undefined}
        >
            <InvoiceBody detail={query.data} tz={params.tz} />
        </Screen>
    );
}

function InvoiceBody({ detail, tz }: { detail: InvoiceDetail; tz?: string | null }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const { invoice, payments } = detail;
    const view = invoiceView(invoice, payments);
    const status = INVOICE_VIEW[view];
    const instructions = view === 'paid' || view === 'void' ? null : detail.payment_instructions;
    const qr = qrSource(instructions);
    const purpose = paymentPurpose(invoice, t);
    const rejection = lastRejection(invoice.id, payments);
    const plan = detail.plan ? planName(detail.plan, t.locale) : planNameByCode(invoice.plan_code, [], t);

    const share = async (message: string) => {
        try {
            await Share.share({ message });
        } catch {
            showToast(t('billing.pay.shareFailed'), 'error');
        }
    };
    const openQr = async (uri: string) => {
        try {
            await Linking.openURL(uri);
        } catch {
            showToast(t('billing.offer.openError'), 'error');
        }
    };

    const period = invoice.period_start && invoice.period_end
        ? `${dateText(invoice.period_start, tz, t)} – ${dateText(invoice.period_end, tz, t)}`
        : null;

    return (
        <>
            <Card variant="accent" padding="md" style={styles.hero} testID="billing-invoice-hero">
                <View style={styles.heroHead}>
                    <Text style={styles.number} accessibilityRole="header">{t('billing.invoice.number', { number: invoice.number })}</Text>
                    <StatusPill label={t(status.key)} tone={status.tone} testID="billing-invoice-status" />
                </View>
                <Text style={styles.amount} testID="billing-invoice-amount">{formatTyiyn(invoice.total_tyiyn, t)}</Text>
                <Text style={styles.muted}>
                    {`${plan} · ${t(invoice.billing_cycle === 'year' ? 'billing.terms.periodYear' : 'billing.terms.periodMonth')}`}
                </Text>
                {view === 'awaiting' || view === 'rejected' ? (
                    <Text style={styles.muted}>{t('billing.invoice.dueLine', { date: dateText(invoice.due_at, tz, t) })}</Text>
                ) : null}
            </Card>

            {view === 'review' ? <FeedbackBanner variant="info" message={t('billing.invoice.reviewNote')} /> : null}
            {view === 'rejected' ? (
                <FeedbackBanner
                    variant="danger"
                    message={rejection ? t('billing.invoice.rejectedNote', { reason: rejection }) : t('billing.invoice.rejectedNoReason')}
                />
            ) : null}
            {view === 'paid' ? <FeedbackBanner variant="success" message={t('billing.invoice.paidNote')} /> : null}
            {view === 'void' ? (
                <FeedbackBanner variant="info" message={t('billing.invoice.voidNote', { reason: invoice.void_reason ?? '—' })} />
            ) : null}

            {instructions ? (
                <Section title={t('billing.pay.title')} caption={t('billing.pay.amountNote', { amount: formatTyiyn(invoice.total_tyiyn, t) })} gap={space.sm}>
                    <Card variant="plain" padding="md" style={styles.card} testID="billing-pay-details">
                        {instructions.name ? <KeyValueRow label={t('billing.pay.recipient')} value={instructions.name} /> : null}
                        {instructions.inn ? <KeyValueRow label={t('billing.pay.inn')} value={instructions.inn} /> : null}
                        {instructions.bank_name ? <KeyValueRow label={t('billing.pay.bank')} value={instructions.bank_name} /> : null}
                        {instructions.bik ? <KeyValueRow label={t('billing.pay.bik')} value={instructions.bik} /> : null}
                        {instructions.account ? <KeyValueRow label={t('billing.pay.account')} value={instructions.account} /> : null}
                        {instructions.address ? <KeyValueRow label={t('billing.pay.address')} value={instructions.address} /> : null}
                        {instructions.phone ? <KeyValueRow label={t('billing.pay.phone')} value={instructions.phone} /> : null}
                        {instructions.email ? <KeyValueRow label={t('billing.pay.email')} value={instructions.email} /> : null}
                        <Button
                            title={t('billing.pay.copyDetails')}
                            accessibilityHint={t('billing.pay.copyHint')}
                            onPress={() => void share(instructionsText(instructions, t))}
                            variant="outline"
                            size="sm"
                            testID="billing-pay-copy-details"
                        />
                    </Card>
                </Section>
            ) : null}

            {qr ? (
                <Section title={t('billing.pay.qr')} caption={t('billing.pay.qrHint')} gap={space.sm}>
                    <Card variant="plain" padding="md" style={styles.qrCard}>
                        {qr.kind === 'image' ? (
                            <>
                                <Image
                                    source={{ uri: qr.uri }}
                                    style={styles.qrImage}
                                    resizeMode="contain"
                                    accessibilityLabel={t('billing.pay.qrAlt')}
                                    testID="billing-pay-qr-image"
                                />
                                <Button title={t('billing.pay.qrOpen')} onPress={() => void openQr(qr.uri)} variant="ghost" size="sm" />
                            </>
                        ) : (
                            <QrCode value={qr.value} size={220} label={t('billing.pay.qrAlt')} testID="billing-pay-qr" />
                        )}
                    </Card>
                </Section>
            ) : null}

            {instructions ? (
                <Section title={t('billing.pay.purpose')} gap={space.sm}>
                    <Card variant="plain" padding="md" style={styles.card}>
                        <Text selectable style={styles.text} testID="billing-pay-purpose">{purpose}</Text>
                        <Button
                            title={t('billing.pay.copy')}
                            accessibilityHint={t('billing.pay.copyHint')}
                            onPress={() => void share(purpose)}
                            variant="outline"
                            size="sm"
                            testID="billing-pay-copy-purpose"
                        />
                    </Card>
                </Section>
            ) : null}

            <Section title={t('billing.invoice.details')} gap={space.sm}>
                <Card variant="plain" padding="md" style={styles.card}>
                    <KeyValueRow label={t('billing.terms.plan')} value={plan} />
                    <KeyValueRow label={t('billing.invoice.kindLabel')} value={t(KIND_KEYS[invoice.period_kind] ?? 'billing.invoice.kind.new')} />
                    <KeyValueRow label={t('billing.terms.period')} value={t(invoice.billing_cycle === 'year' ? 'billing.terms.periodYear' : 'billing.terms.periodMonth')} />
                    {period ? <KeyValueRow label={t('billing.invoice.periodDates')} value={period} /> : null}
                    <KeyValueRow label={t('billing.terms.price')} value={formatTyiyn(invoice.price_tyiyn, t)} />
                    {invoice.discount_tyiyn > 0 ? (
                        <KeyValueRow label={t('billing.invoice.discount')} value={`−${formatTyiyn(invoice.discount_tyiyn, t)}`} tone="success" />
                    ) : null}
                    <KeyValueRow label={t('billing.invoice.total')} value={formatTyiyn(invoice.total_tyiyn, t)} emphasis />
                    <Text style={styles.muted}>{taxText(invoice.tax_line, t)}</Text>
                    <KeyValueRow label={t('billing.invoice.issued')} value={dateText(invoice.issued_at, tz, t)} />
                    {invoice.paid_at ? <KeyValueRow label={t('billing.invoice.paidAt')} value={dateText(invoice.paid_at, tz, t)} /> : null}
                </Card>
            </Section>

            {payments.length > 0 ? (
                <Section title={t('billing.invoice.payments')} gap={space.sm}>
                    <ListGroup>
                        {payments.map((payment) => {
                            const paymentStatus = PAYMENT_STATUS[payment.status];
                            const subtitle = [
                                t(METHOD_KEYS[payment.method] ?? 'billing.method.bank_transfer'),
                                payment.bank_reference ? t('billing.payment.reference', { value: payment.bank_reference }) : null,
                                payment.has_receipt ? t('billing.payment.receipt') : null,
                                payment.status === 'rejected' && payment.reject_reason ? payment.reject_reason : null,
                                payment.refunded_tyiyn ? t('billing.payment.refunded', { amount: formatTyiyn(payment.refunded_tyiyn, t) }) : null,
                            ].filter(Boolean).join(' · ');
                            return (
                                <ListRow
                                    key={payment.id}
                                    icon="cash-outline"
                                    iconTone={paymentStatus.tone}
                                    title={`${dayLabel(payment.paid_on, t.locale)} · ${formatTyiyn(payment.amount_tyiyn, t)}`}
                                    subtitle={subtitle}
                                    trailing={<StatusPill label={t(paymentStatus.key)} tone={paymentStatus.tone} />}
                                    numberOfLines={3}
                                    testID={`billing-payment-${payment.id}`}
                                />
                            );
                        })}
                    </ListGroup>
                </Section>
            ) : null}
        </>
    );
}

const styles = StyleSheet.create({
    hero: { gap: space.sm },
    heroHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
    number: { ...typeScale.headline, color: colors.text.primary, flexShrink: 1 },
    amount: { ...typeScale.display, color: colors.text.primary },
    card: { gap: space.sm },
    qrCard: { alignItems: 'center', gap: space.sm },
    qrImage: { width: 220, height: 220, backgroundColor: '#ffffff' },
    text: { ...typeScale.body, color: colors.text.primary },
    muted: { ...typeScale.caption, color: colors.text.secondary },
});
