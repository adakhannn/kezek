import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { CERTIFICATE_PAYMENTS, CERTIFICATE_SUMS, MAX_CERTIFICATE_NAME, parseCertificateSum, type CertificatePayment, type GiftCertificate } from '@shared-client/giftCertificates';

import Button from '../../../components/ui/Button';
import ChipGroup from '../../../components/ui/ChipGroup';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import Sheet from '../../../components/ui/Sheet';
import { space } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { getErrorMessage } from '../../../lib/errors';
import { planErrorMessage } from '../billing/planErrors';
import { formatMoney, formatNumber } from '../opsKit/money';
import { ui } from '../opsKit/ui';
import { fetchDashboardBranches } from '../visitPackages/visitPackagesData';
import { certificatePayment, newCertificateKey, sellCertificate } from './certificatesData';

const DEFAULT_SUM = String(CERTIFICATE_SUMS[1]);

/** «Продать сертификат»: the sum, for whom, from whom, how it was paid. The business took the money itself. */
export default function SellCertificateSheet({ bizId, visible, onClose, onSold }: {
    bizId: string; visible: boolean; onClose: () => void; onSold: (certificate: GiftCertificate) => void;
}) {
    const { t, locale } = useLanguage();
    const [chosen, setChosen] = useState<string>(DEFAULT_SUM);
    const [own, setOwn] = useState('');
    const [recipient, setRecipient] = useState('');
    const [giver, setGiver] = useState('');
    const [payment, setPayment] = useState<CertificatePayment>('cash');
    const [branchId, setBranchId] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // One key for one certificate: pressing again after a lost answer shows the one already sold. Other details are another certificate.
    const attempt = useRef<{ body: string; key: string } | null>(null);
    const branches = useQuery({ queryKey: ['manage-branches-list', bizId], queryFn: fetchDashboardBranches, enabled: visible }).data ?? [];

    useEffect(() => {
        if (!visible) return;
        setChosen(DEFAULT_SUM);
        setOwn('');
        setRecipient('');
        setGiver('');
        setPayment('cash');
        setBranchId('');
        setError(null);
        attempt.current = null;
    }, [visible]);

    const amount = chosen === 'own' ? parseCertificateSum(own) : Number(chosen);
    const needsBranch = branches.length > 1;
    const ready = amount !== null && (!needsBranch || branchId !== '');

    const sell = async () => {
        if (amount === null || !ready || busy) return;
        setBusy(true);
        setError(null);
        const sale = { amount, paymentMethod: payment, branchId: branchId || null, recipientName: recipient.trim() || null, giverName: giver.trim() || null };
        const body = JSON.stringify(sale);
        if (attempt.current?.body !== body) attempt.current = { body, key: newCertificateKey() };
        try {
            onSold(await sellCertificate(bizId, sale, attempt.current.key));
        } catch (failure) {
            setError(planErrorMessage(failure, t) ?? getErrorMessage(failure, t('certificates.actionError'), t));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet visible={visible} onClose={() => { if (!busy) onClose(); }} title={t('certificates.sale.title')} contentStyle={styles.content} testID="sell-certificate">
            <View style={styles.choice}>
                <Text style={ui.overline}>{t('certificates.sale.sum')}</Text>
                <ChipGroup
                    layout="wrap"
                    options={[...CERTIFICATE_SUMS.map((sum) => ({ key: String(sum), label: formatNumber(sum, locale) })), { key: 'own', label: t('certificates.sale.own') }]}
                    value={chosen}
                    onChange={setChosen}
                    accessibilityLabel={t('certificates.sale.sum')}
                    disabled={busy}
                    testID="certificate-sum"
                />
            </View>
            {chosen === 'own' ? (
                <FormField
                    label={t('certificates.sale.ownLabel')} value={own} onChangeText={setOwn} keyboardType="number-pad" editable={!busy}
                    hint={t('certificates.sale.ownHint')} error={own.trim() && amount === null ? t('certificates.sale.ownHint') : undefined} testID="certificate-own-sum"
                />
            ) : null}
            <FormField label={t('certificates.sale.recipient')} hint={t('certificates.sale.recipientHint')} value={recipient} onChangeText={setRecipient} maxLength={MAX_CERTIFICATE_NAME} editable={!busy} testID="certificate-recipient" />
            <FormField label={t('certificates.sale.giver')} value={giver} onChangeText={setGiver} maxLength={MAX_CERTIFICATE_NAME} editable={!busy} testID="certificate-giver" />
            <View style={styles.choice}>
                <Text style={ui.overline}>{t('certificates.sale.payment')}</Text>
                <ChipGroup
                    layout="wrap"
                    options={CERTIFICATE_PAYMENTS.map((method) => ({ key: method, label: certificatePayment(method, t) }))}
                    value={payment}
                    onChange={setPayment}
                    accessibilityLabel={t('certificates.sale.payment')}
                    disabled={busy}
                    testID="certificate-payment"
                />
            </View>
            {needsBranch ? (
                <View style={styles.choice}>
                    <Text style={ui.overline}>{t('certificates.sale.branch')}</Text>
                    <ChipGroup
                        layout="wrap"
                        options={branches.map((branch) => ({ key: branch.id, label: branch.name }))}
                        value={branchId || null}
                        onChange={setBranchId}
                        accessibilityLabel={t('certificates.sale.branch')}
                        disabled={busy}
                        testID="certificate-branch"
                    />
                </View>
            ) : null}
            <Text style={ui.muted}>{t('certificates.sale.terms')}</Text>
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            <Button
                title={amount === null ? t('certificates.sale.submitEmpty') : t('certificates.sale.submit', { amount: formatMoney(amount, t) })}
                onPress={() => void sell()} disabled={!ready} loading={busy} size="lg" fullWidth testID="certificate-sell"
            />
        </Sheet>
    );
}

const styles = StyleSheet.create({
    content: { gap: space.lg, paddingBottom: space.lg },
    choice: { gap: space.sm },
});
