import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import ActionBar from '../../../components/ui/ActionBar';
import Button from '../../../components/ui/Button';
import Card from '../../../components/ui/Card';
import { DateField } from '../../../components/ui/DateTimeFields';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField, { FieldGroup } from '../../../components/ui/FormField';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import { RadioRow } from '../../../components/ui/SelectionRow';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ScreenSkeleton } from '../opsKit/ui';
import {
    billingKeys,
    billingErrorMessage,
    businessDay,
    fetchInvoice,
    formatTyiyn,
    previousDay,
    RECEIPT_MAX_BYTES,
    reportFormErrors,
    reportPayment,
    type PaymentMethod,
    type ReceiptFile,
    type ReportErrors,
    type ReportForm,
} from './billingData';

type Navigation = NativeStackNavigationProp<RootStackParamList, 'ManageBillingReport'>;

const METHODS: PaymentMethod[] = ['bank_transfer', 'qr'];

/**
 * «Я оплатил» (POST /api/dashboard/billing/invoices/[id]/report-payment): how and when the invoice
 * was paid, the bank's operation number and/or a photo of the receipt. Kelchi confirms it by hand.
 * The app has no document picker, so the receipt is a photo (JPEG from the gallery).
 */
export default function ManageBillingReportScreen() {
    const navigation = useNavigation<Navigation>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageBillingReport'>>();
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const today = businessDay(new Date().toISOString(), params.tz);
    const [form, setForm] = useState<ReportForm>({ method: 'bank_transfer', paid_on: today, bank_reference: '', payer_name: '', payer_inn: '' });
    const [receipt, setReceipt] = useState<ReceiptFile | null>(null);
    const [errors, setErrors] = useState<ReportErrors>({});
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const invoice = useQuery({
        queryKey: billingKeys.invoice(params.bizId, params.invoiceId),
        queryFn: () => fetchInvoice(params.bizId, params.invoiceId),
    });

    if (invoice.isLoading) return <ScreenSkeleton testID="billing-report-loading" />;
    if (invoice.error || !invoice.data) return <LoadError screen title={t('billing.invoice.loadError')} onRetry={() => void invoice.refetch()} />;
    const { number, total_tyiyn: total, issued_at: issuedAt } = invoice.data.invoice;
    const update = (patch: Partial<ReportForm>) => setForm((value) => ({ ...value, ...patch }));

    const pick = async () => {
        let result: ImagePicker.ImagePickerResult;
        try {
            result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
        } catch {
            showToast(t('billing.report.pickError'), 'error');
            return;
        }
        if (result.canceled || !result.assets?.[0]) return;
        const asset = result.assets[0];
        if (asset.mimeType && !asset.mimeType.startsWith('image/')) {
            showToast(t('billing.report.error.notImage'), 'error');
            return;
        }
        if (typeof asset.fileSize === 'number' && asset.fileSize > RECEIPT_MAX_BYTES) {
            showToast(t('billing.report.error.tooLarge'), 'error');
            return;
        }
        setReceipt({ uri: asset.uri, mimeType: asset.mimeType ?? 'image/jpeg', fileName: asset.fileName ?? null, fileSize: asset.fileSize ?? null });
        setErrors((value) => ({ ...value, evidence: undefined }));
    };

    const submit = async () => {
        const found = reportFormErrors(form, receipt !== null, today);
        setErrors(found);
        setError(null);
        if (Object.values(found).some(Boolean)) return;
        setSaving(true);
        try {
            await reportPayment(params.bizId, params.invoiceId, form, receipt);
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: billingKeys.invoice(params.bizId, params.invoiceId) }),
                queryClient.invalidateQueries({ queryKey: billingKeys.overview(params.bizId) }),
            ]);
            showToast(t('billing.report.sent'), 'success');
            navigation.goBack();
        } catch (cause) {
            setError(billingErrorMessage(cause, t('billing.report.error.save'), t));
        } finally {
            setSaving(false);
        }
    };

    // The server accepts a date from the day before the invoice was issued up to today.
    const earliest = previousDay(businessDay(issuedAt, params.tz));

    return (
        <Screen
            keyboard
            testID="billing-report-screen"
            footer={<ActionBar primary={{ title: t('billing.report.submit'), onPress: () => void submit(), loading: saving, testID: 'billing-report-submit' }} />}
        >
            <ScreenIntro>{t('billing.report.intro', { number, amount: formatTyiyn(total, t) })}</ScreenIntro>
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}

            <FieldGroup title={t('billing.report.method')}>
                <Card variant="plain" padding="sm">
                    {METHODS.map((method) => (
                        <RadioRow
                            key={method}
                            label={t(method === 'qr' ? 'billing.method.qr' : 'billing.method.bank_transfer')}
                            selected={form.method === method}
                            onSelect={() => update({ method })}
                            testID={`billing-report-method-${method}`}
                        />
                    ))}
                </Card>
            </FieldGroup>

            <FieldGroup title={t('billing.report.paymentGroup')}>
                <DateField
                    label={t('billing.report.date')}
                    required
                    value={form.paid_on}
                    onChange={(paid_on) => update({ paid_on })}
                    maxDate={today}
                    minDate={earliest || undefined}
                    timeZone={params.tz ?? undefined}
                    error={errors.paid_on ? t(errors.paid_on) : undefined}
                    testID="billing-report-date"
                />
                <FormField
                    label={t('billing.report.reference')}
                    hint={t('billing.report.referenceHint')}
                    value={form.bank_reference}
                    onChangeText={(bank_reference) => { update({ bank_reference }); setErrors((value) => ({ ...value, evidence: undefined })); }}
                    error={errors.bank_reference ? t(errors.bank_reference) : undefined}
                    maxLength={100}
                    autoCapitalize="none"
                    testID="billing-report-reference"
                />
                <FormField
                    label={t('billing.report.payer')}
                    value={form.payer_name}
                    onChangeText={(payer_name) => update({ payer_name })}
                    error={errors.payer_name ? t(errors.payer_name) : undefined}
                    maxLength={200}
                    testID="billing-report-payer"
                />
                <FormField
                    label={t('billing.report.payerInn')}
                    hint={t('billing.buyer.innHint')}
                    value={form.payer_inn}
                    onChangeText={(payer_inn) => update({ payer_inn: payer_inn.replace(/\D/g, '') })}
                    error={errors.payer_inn ? t(errors.payer_inn) : undefined}
                    keyboardType="number-pad"
                    maxLength={14}
                    testID="billing-report-payer-inn"
                />
            </FieldGroup>

            <FieldGroup title={t('billing.report.receipt')} caption={t('billing.report.receiptHint')}>
                <View style={styles.receipt}>
                    {receipt ? (
                        <View style={styles.preview}>
                            <Image source={{ uri: receipt.uri }} style={styles.thumb} accessibilityLabel={t('billing.report.attached')} testID="billing-report-receipt-preview" />
                            <Text style={styles.muted}>{t('billing.report.attached')}</Text>
                        </View>
                    ) : null}
                    <View style={styles.actions}>
                        <Button
                            title={t(receipt ? 'billing.report.replace' : 'billing.report.attach')}
                            onPress={() => void pick()}
                            variant="outline"
                            size="sm"
                            testID="billing-report-attach"
                        />
                        {receipt ? (
                            <Button title={t('billing.report.remove')} onPress={() => setReceipt(null)} variant="ghost" size="sm" testID="billing-report-remove" />
                        ) : null}
                    </View>
                    {errors.evidence ? <Text style={styles.error} testID="billing-report-evidence-error">{t(errors.evidence)}</Text> : null}
                </View>
            </FieldGroup>
        </Screen>
    );
}

const styles = StyleSheet.create({
    receipt: { gap: space.sm, marginBottom: space.lg },
    preview: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    thumb: { width: 64, height: 64, borderRadius: radii.md, backgroundColor: colors.fill.input },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    error: { ...typeScale.caption, color: colors.tone.danger.fg },
});
