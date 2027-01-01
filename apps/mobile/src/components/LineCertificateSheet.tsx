import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { certificateCode, type LineCertificate } from '@shared-client/giftCertificates';

import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';
import { useLanguage } from '../i18n';
import { getErrorMessage } from '../lib/errors';
import { positiveAmount } from '../lib/shiftLine';
import { formatPrice } from '../utils/format';
import Button from './ui/Button';
import FeedbackBanner from './ui/FeedbackBanner';
import FormField from './ui/FormField';
import Sheet from './ui/Sheet';

/** The saved line of an open shift a certificate pays for. */
export type CertificateLine = {
    id: string; clientName: string; serviceName: string; serviceAmount: number; consumablesAmount: number;
    packageAmount?: number | null; certificateId?: string | null; certificateAmount?: number | null;
};

export const lineHasCertificate = (line: Pick<CertificateLine, 'certificateId' | 'certificateAmount'>): boolean => !!line.certificateId || positiveAmount(line.certificateAmount) > 0;

/** The line the sheet is open for, as the shift has it now. */
export function certificateLine<T extends Omit<CertificateLine, 'id'> & { id?: string }>(items: readonly T[], id: string | null): CertificateLine | null {
    const item = id ? items.find((one) => one.id === id) : undefined;
    return item ? { ...item, id: id as string } : null;
}

/**
 * «Оплата сертификатом» of one line (docs/GIFT_CERTIFICATES.md), for the master on their own shift and the owner on anybody's. The database
 * takes as much as the certificate still has; `onSet` sends the code (null takes the certificate off) and reads the shift again.
 */
export default function LineCertificateSheet({ line, onClose, onSet }: {
    line: CertificateLine | null; onClose: () => void; onSet: (itemId: string, code: string | null) => Promise<LineCertificate>;
}) {
    const { t, locale } = useLanguage();
    const money = (value: number) => formatPrice(value, locale);
    const [typed, setTyped] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const id = line?.id;

    useEffect(() => {
        setTyped('');
        setError(null);
        setDone(null);
    }, [id]);

    const price = line ? Math.max(0, line.serviceAmount - positiveAmount(line.packageAmount)) + line.consumablesAmount : 0;
    const paid = positiveAmount(line?.certificateAmount);
    const rest = Math.max(0, Math.round((price - paid) * 100) / 100);

    const set = async (code: string | null) => {
        if (!line || busy) return;
        setBusy(true);
        setError(null);
        setDone(null);
        try {
            const answer = await onSet(line.id, code);
            setDone(code ? t('certificates.line.done', { amount: money(answer.certificateAmount), left: money(answer.left ?? 0) }) : t('certificates.line.removed'));
            setTyped('');
        } catch (failure) {
            setError(getErrorMessage(failure, t('certificates.line.failed'), t));
        } finally {
            setBusy(false);
        }
    };
    const apply = () => {
        const code = certificateCode(typed);
        if (!code) setError(t('certificates.line.badCode'));
        else if (price <= 0) setError(t('certificates.line.noPrice'));
        else void set(code);
    };

    return (
        <Sheet visible={!!line} onClose={() => { if (!busy) onClose(); }} title={t('certificates.line.open')} contentStyle={styles.content} testID="line-certificate">
            {line ? <Text style={styles.muted}>{[line.clientName || t('staff.client'), line.serviceName, money(line.serviceAmount)].filter(Boolean).join(' · ')}</Text> : null}
            {done ? <FeedbackBanner variant="success" message={done} compact /> : null}
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            {line && lineHasCertificate(line) ? (
                <>
                    <Text style={styles.strong}>{t('certificates.line.paid', { amount: money(paid) })}</Text>
                    <Text style={styles.text}>{rest > 0 ? t('certificates.line.rest', { amount: money(rest) }) : t('certificates.line.restNone')}</Text>
                    <Button title={t('certificates.line.remove')} onPress={() => void set(null)} loading={busy} variant="outline" fullWidth testID="line-certificate-remove" />
                </>
            ) : (
                <>
                    <FormField
                        label={t('certificates.line.label')} hint={t('certificates.line.hint')} value={typed} onChangeText={(value) => { setTyped(value); setError(null); }}
                        autoCapitalize="characters" autoCorrect={false} maxLength={200} editable={!busy} returnKeyType="done" onSubmitEditing={apply} testID="line-certificate-code"
                    />
                    <Button title={t('certificates.line.apply')} onPress={apply} disabled={!typed.trim()} loading={busy} size="lg" fullWidth testID="line-certificate-apply" />
                </>
            )}
        </Sheet>
    );
}

const styles = StyleSheet.create({
    content: { gap: space.lg, paddingBottom: space.lg },
    muted: { ...typeScale.caption, color: colors.text.secondary },
    strong: { ...typeScale.headline, color: colors.text.primary },
    text: { ...typeScale.callout, fontWeight: '400', color: colors.text.primary },
});
