import { useEffect, useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MAX_CERTIFICATE_DAYS, spellCertificateCode, type GiftCertificateCard, type GiftCertificateEvent } from '@shared-client/giftCertificates';

import Button from '../../../components/ui/Button';
import ButtonRow from '../../../components/ui/ButtonRow';
import { DateField } from '../../../components/ui/DateTimeFields';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import { KeyValueRow } from '../../../components/ui/ListRow';
import QrFrame from '../../../components/ui/QrFrame';
import Section from '../../../components/ui/Section';
import Sheet from '../../../components/ui/Sheet';
import { SkeletonList } from '../../../components/ui/Skeleton';
import { colors } from '../../../constants/colors';
import { space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { getErrorMessage } from '../../../lib/errors';
import { openWebAsCurrentUser } from '../../../lib/webLinks';
import { formatYmd } from '../../../utils/format';
import { shortDateTime } from '../opsKit/format';
import { todayInTz } from '../opsKit/dates';
import { formatMoney } from '../opsKit/money';
import { LoadError, ui } from '../opsKit/ui';
import {
    addDays, addYear, certificateKeys, certificateLink, certificatePayment, certificateWebPath, changeCertificate, fetchCertificate, invalidateCertificates, type CertificateChange,
} from './certificatesData';

type Step = 'card' | 'extend' | 'reissue' | 'refund';

/** One certificate: its QR, what it was spent on, and what the owner may do with it. `fresh`: it was sold a moment ago. */
export default function CertificateSheet({ bizId, bizName, tz, opened, onClose }: {
    bizId: string; bizName?: string | null; tz?: string | null; opened: { id: string; fresh: boolean } | null; onClose: () => void;
}) {
    const { t, locale } = useLanguage();
    const queryClient = useQueryClient();
    const [step, setStep] = useState<Step>('card');
    const [until, setUntil] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const id = opened?.id ?? '';
    const query = useQuery({ queryKey: certificateKeys.card(bizId, id), queryFn: () => fetchCertificate(id), enabled: !!id, staleTime: 0 });
    const card = query.data ?? null;
    const money = (value: number) => formatMoney(value, t);
    const day = (value: string) => formatYmd(value, locale);

    useEffect(() => {
        setStep('card');
        setError(null);
        setNotice(null);
    }, [id]);

    const go = (next: Step) => {
        setError(null);
        setNotice(null);
        setReason('');
        if (card) setUntil(addYear(card.validUntil));
        setStep(next);
    };

    const act = async (change: CertificateChange, done: string) => {
        if (!card || busy) return;
        setBusy(true);
        setError(null);
        try {
            await changeCertificate(bizId, card, change);
            setNotice(done);
            setStep('card');
            invalidateCertificates(queryClient, bizId);
        } catch (failure) {
            setError(getErrorMessage(failure, t('certificates.actionError'), t));
        }
        // After a refusal too: somebody may have used the certificate or changed it in the meantime.
        await query.refetch();
        setBusy(false);
    };

    const share = (certificate: GiftCertificateCard) => {
        const url = certificateLink(certificate.code);
        Share.share({ message: t('certificates.share.text', { amount: money(certificate.amount), name: bizName ?? 'Kelchi', url }) })
            .catch(() => setError(t('certificates.share.failed')));
    };
    const openPicture = async (code: string) => {
        try { await openWebAsCurrentUser(certificateWebPath(code)); } catch (failure) { setError(getErrorMessage(failure, t('certificates.actionError'), t)); }
    };

    const event = (row: GiftCertificateEvent) => {
        const params = { amount: money(Math.abs(row.amount ?? 0)), date: row.validUntil ? day(row.validUntil) : '' };
        return t(row.kind === 'line' && (row.amount ?? 0) < 0 ? 'certificates.event.lineBack' : `certificates.event.${row.kind}`, params);
    };

    const fresh = !!opened?.fresh && !notice && step === 'card';
    const title = fresh ? t('certificates.sale.done')
        : step === 'extend' ? t('certificates.extend')
        : step === 'reissue' ? t('certificates.reissue.title')
        : step === 'refund' && card ? t('certificates.refund.title', { amount: money(card.left) })
        : card ? t('certificates.card.title', { amount: money(card.amount) }) : t('certificates.title');
    const back = <Button title={t('certificates.back')} onPress={() => { setError(null); setStep('card'); }} variant="outline" size="lg" disabled={busy} />;

    return (
        <Sheet visible={!!opened} onClose={() => { if (!busy) onClose(); }} title={title} contentStyle={styles.content} testID="certificate-card">
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            {notice ? <FeedbackBanner variant="success" message={notice} compact /> : null}
            {!card && query.isError ? <LoadError title={t('certificates.loadError')} onRetry={() => void query.refetch()} /> : null}
            {!card && !query.isError ? <SkeletonList rows={3} avatar={false} /> : null}

            {card && step === 'card' ? (
                <>
                    {/* A spent or expired one is not handed over again; extending brings the QR back. */}
                    {card.state === 'active' ? (
                        <>
                            <Text style={styles.text}>{t('certificates.picture.hint')}</Text>
                            <View style={styles.qr}>
                                <QrFrame value={certificateLink(card.code)} size={220} label={t('certificates.picture.alt', { amount: money(card.amount) })} name={bizName} testID="certificate-qr" />
                            </View>
                            <ButtonRow columns={2}>
                                <Button title={t('certificates.share')} onPress={() => share(card)} testID="certificate-share" />
                                <Button title={t('certificates.picture')} onPress={() => void openPicture(card.code)} variant="outline" testID="certificate-picture" />
                            </ButtonRow>
                        </>
                    ) : null}
                    <View style={styles.lines}>
                        <Text style={styles.left} testID="certificate-left">
                            {card.state === 'cancelled'
                                ? t('certificates.card.refunded', { amount: money(card.refundAmount ?? 0) })
                                : t('certificates.leftOf', { left: money(card.left), amount: money(card.amount) })}
                        </Text>
                        <Text style={ui.muted}>{[t(`certificates.state.${card.state}`), t('certificates.until', { date: day(card.validUntil) })].join(' · ')}</Text>
                        <Text style={ui.muted} selectable>{`${t('certificates.code')} ${spellCertificateCode(card.code)}`}</Text>
                        {card.recipientName || card.giverName ? (
                            <Text style={ui.muted}>{[card.recipientName, card.giverName ? t('certificates.from', { name: card.giverName }) : null].filter(Boolean).join(' · ')}</Text>
                        ) : null}
                        <Text style={ui.muted}>
                            {[
                                t('certificates.card.sold', { date: shortDateTime(card.soldAt, tz), payment: certificatePayment(card.paymentMethod, t).replace(/^./, (letter) => letter.toLowerCase()) }),
                                card.soldByName ? t('certificates.card.soldBy', { name: card.soldByName }) : null,
                            ].filter(Boolean).join(' · ')}
                        </Text>
                        {card.cancelReason ? <Text style={ui.muted}>{t('certificates.card.reason', { reason: card.cancelReason })}</Text> : null}
                    </View>
                    {card.state !== 'cancelled' && card.left > 0 ? (
                        <>
                            <ButtonRow columns={2}>
                                <Button title={t('certificates.extend')} onPress={() => go('extend')} variant="outline" testID="certificate-extend" />
                                <Button title={t('certificates.reissue')} onPress={() => go('reissue')} variant="outline" testID="certificate-reissue" />
                                <Button title={t('certificates.refund')} onPress={() => go('refund')} variant="outline" disabled={card.inOpenShift} testID="certificate-refund" />
                            </ButtonRow>
                            {card.inOpenShift ? <Text style={ui.muted}>{t('certificates.refund.openShift')}</Text> : null}
                        </>
                    ) : null}
                    <Section title={t('certificates.card.uses')} gap={space.xs}>
                        {card.uses.length === 0 ? <Text style={ui.muted}>{t('certificates.card.noUses')}</Text> : card.uses.map((use) => (
                            <KeyValueRow key={use.id} label={[use.serviceName || '—', day(use.date), use.staffName].filter(Boolean).join(' · ')} value={money(use.amount)} />
                        ))}
                    </Section>
                    <Section title={t('certificates.card.events')} gap={space.xs}>
                        {card.events.map((row, index) => (
                            <Text key={`${row.at}-${index}`} style={ui.muted}>{[shortDateTime(row.at, tz), event(row), row.actorName ?? (row.staffName ? t('certificates.event.shiftOf', { name: row.staffName }) : null)].filter(Boolean).join(' · ')}</Text>
                        ))}
                    </Section>
                </>
            ) : null}

            {card && step === 'extend' ? (
                <>
                    <DateField
                        label={t('certificates.extend.label')} value={until} onChange={setUntil} timeZone={tz}
                        minDate={addDays(card.validUntil, 1)} maxDate={addDays(todayInTz(tz), MAX_CERTIFICATE_DAYS - 1)} disabled={busy} testID="certificate-until"
                    />
                    <ButtonRow mainLast>
                        {back}
                        <Button title={t('certificates.extend.submit')} onPress={() => void act({ action: 'extend', validUntil: until }, t('certificates.extend.done'))} size="lg" disabled={until <= card.validUntil} loading={busy} testID="certificate-extend-confirm" />
                    </ButtonRow>
                </>
            ) : null}
            {card && step === 'reissue' ? (
                <>
                    <Text style={styles.text}>{t('certificates.reissue.text')}</Text>
                    <ButtonRow mainLast>
                        {back}
                        <Button title={t('certificates.reissue.submit')} onPress={() => void act({ action: 'reissue' }, t('certificates.reissue.done'))} size="lg" loading={busy} testID="certificate-reissue-confirm" />
                    </ButtonRow>
                </>
            ) : null}
            {card && step === 'refund' ? (
                <>
                    <Text style={styles.text}>{t('certificates.refund.text', { payment: certificatePayment(card.paymentMethod, t).replace(/^./, (letter) => letter.toLowerCase()) })}</Text>
                    <FormField label={t('certificates.refund.reason')} hint={t('certificates.refund.reasonHint')} value={reason} onChangeText={setReason} maxLength={500} editable={!busy} testID="certificate-reason" />
                    <ButtonRow mainLast>
                        {back}
                        <Button
                            title={t('certificates.refund.submit')} variant="danger" size="lg" disabled={reason.trim().length < 3} loading={busy} testID="certificate-refund-confirm"
                            onPress={() => void act({ action: 'cancel', reason: reason.trim(), expectedRefund: card.left }, t('certificates.refund.done', { amount: money(card.left) }))}
                        />
                    </ButtonRow>
                </>
            ) : null}
        </Sheet>
    );
}

const styles = StyleSheet.create({
    content: { gap: space.lg, paddingBottom: space.lg },
    qr: { alignItems: 'center' },
    lines: { gap: space.xxs },
    left: { ...typeScale.headline, color: colors.text.primary },
    text: { ...typeScale.callout, fontWeight: '400', color: colors.text.primary },
});
