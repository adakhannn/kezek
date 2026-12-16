import { useContext, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';

import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import { colors } from '../../../constants/colors';
import { layout, radii, space, typeScale } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import { getApiErrorStatus, getErrorMessage } from '../../../lib/errors';
import { planErrorMessage } from '../billing/planErrors';
import { formatMoney } from '../opsKit/money';
import { ui } from '../opsKit/ui';
import {
    cancelSoldPackage,
    changedRefund,
    invalidatePackageQueries,
    isValidCancelReason,
    newSaleKey,
    packageRefusalMessage,
    paymentMethodLabel,
    type SoldPackage,
} from './visitPackagesData';

/**
 * D2 «Отменить пакет»: the dialog shows what the client gets back and how (the sale's method) before the
 * call; the reason is required (3–500 characters). The server computes the refund and answers 409 with the
 * new amount when a visit was used meanwhile; the dialog then shows it and asks again.
 */
export default function CancelPackageModal({ bizId, pkg, clientName, onClose }: { bizId: string; pkg: SoldPackage | null; clientName: string; onClose: () => void }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const insets = useContext(SafeAreaInsetsContext);
    const [reason, setReason] = useState('');
    const [refund, setRefund] = useState<number | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // One request id per attempt: a lost answer replays the same cancel; a refusal starts a new attempt.
    const requestId = useRef<string | null>(null);

    useEffect(() => {
        setReason('');
        setError(null);
        setSaving(false);
        setRefund(pkg?.refund_preview ?? null);
        requestId.current = null;
    }, [pkg?.id, pkg?.refund_preview]);

    const close = () => {
        if (!saving) onClose();
    };

    const submit = async () => {
        if (!pkg || saving) return;
        if (!isValidCancelReason(reason)) { setError(t('ops.packages.cancel.reasonPrompt')); return; }
        requestId.current ??= newSaleKey();
        setSaving(true);
        setError(null);
        try {
            const result = await cancelSoldPackage(bizId, pkg.id, { reason, requestId: requestId.current, expectedRefund: refund });
            invalidatePackageQueries(queryClient);
            showToast(
                result.refundAmount > 0
                    ? t('ops.packages.cancel.doneRefund', { amount: formatMoney(result.refundAmount, t) })
                    : t('ops.packages.cancel.done'),
                'success',
            );
            onClose();
        } catch (cancelError) {
            requestId.current = null;
            const changed = changedRefund(cancelError);
            if (changed !== null) {
                // A visit was used meanwhile: show the new amount and let the manager confirm again.
                setRefund(changed);
                setError(t('ops.packages.cancel.refundChanged', { amount: formatMoney(changed, t) }));
            } else {
                // A refusal (already cancelled, a visit still in an open shift) is shown as is: no automatic retry.
                if (getApiErrorStatus(cancelError) === 409) invalidatePackageQueries(queryClient);
                setError(packageRefusalMessage(cancelError, t) ?? planErrorMessage(cancelError, t) ?? getErrorMessage(cancelError, t('ops.packages.cancel.failed'), t));
            }
        } finally {
            setSaving(false);
        }
    };

    const method = paymentMethodLabel(pkg?.payment_method, t);
    // The server decides the amount; an expired package says why there is nothing to return (N8).
    const refundText = refund != null && refund > 0
        ? t('ops.packages.cancel.refund', { amount: formatMoney(refund, t), method: method ?? '—' })
        : pkg?.status === 'expired'
            ? t('ops.packages.cancel.expiredRefund', { amount: formatMoney(refund ?? 0, t) })
            : t('ops.packages.cancel.noRefund');

    return (
        <Modal visible={!!pkg} animationType="slide" transparent onRequestClose={close}>
            <View style={styles.backdrop}>
                <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel={t('ops.packages.cancel.keep')} />
                <View style={[styles.sheet, { paddingBottom: space.lg + (insets?.bottom ?? 0) }]}>
                    <View style={styles.handle} />
                    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" testID="cancel-package-modal">
                        <Text style={styles.title} accessibilityRole="header">{t('ops.packages.cancel.title')}</Text>
                        <Text style={ui.muted}>{clientName}</Text>
                        <View style={styles.refund} accessible accessibilityLiveRegion="polite">
                            <Text style={styles.refundText} testID="cancel-package-refund">{refundText}</Text>
                            <Text style={ui.muted}>{t('ops.packages.cancel.hint')}</Text>
                        </View>
                        {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
                        <FormField
                            label={t('ops.packages.cancel.reason')}
                            required
                            value={reason}
                            onChangeText={(value) => { setReason(value); setError(null); }}
                            maxLength={500}
                            hint={t('ops.packages.cancel.reasonPrompt')}
                            editable={!saving}
                            testID="cancel-package-reason"
                        />
                    </ScrollView>
                    <View style={styles.buttons}>
                        <View style={styles.cancel}>
                            <Button title={t('ops.packages.cancel.keep')} onPress={close} variant="outline" size="lg" disabled={saving} fullWidth />
                        </View>
                        <View style={styles.confirm}>
                            <Button
                                title={t('ops.packages.cancel.confirm')}
                                onPress={() => void submit()}
                                size="lg"
                                variant="danger"
                                loading={saving}
                                disabled={saving}
                                fullWidth
                                testID="cancel-package-confirm"
                            />
                        </View>
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.surface.overlay },
    sheet: {
        maxHeight: '85%',
        backgroundColor: colors.surface.card,
        borderTopLeftRadius: radii.xxl,
        borderTopRightRadius: radii.xxl,
        paddingHorizontal: layout.gutter,
        paddingTop: space.sm,
        gap: space.lg,
    },
    handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: radii.pill, backgroundColor: colors.fill.track },
    content: { gap: space.md },
    title: { ...typeScale.headline, color: colors.text.primary },
    refund: {
        gap: space.xxs,
        padding: space.md,
        borderRadius: radii.lg,
        backgroundColor: colors.tone.warning.bg,
    },
    refundText: { ...typeScale.bodyStrong, color: colors.text.primary },
    buttons: { flexDirection: 'row', gap: space.md },
    cancel: { flex: 1 },
    confirm: { flex: 2 },
});
