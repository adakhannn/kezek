'use client';

import { MAX_CERTIFICATE_DAYS, spellCertificateCode, type GiftCertificate, type GiftCertificateCard, type GiftCertificateEvent } from '@shared-client/giftCertificates';
import { useCallback, useEffect, useState } from 'react';

import { askCertificates } from './certificatesClient';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { CertificatePicture, certificateDay } from '@/components/certificates/CertificatePicture';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { formatMoney } from '@/lib/finance/financeFormat';
import { formatLocalizedDate } from '@/lib/kyDateFormat';

type Step = 'card' | 'extend' | 'reissue' | 'refund';

const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
const addYear = (day: string) => `${Number(day.slice(0, 4)) + 1}${day.slice(4) === '-02-29' ? '-02-28' : day.slice(4)}`;

/** One certificate: its picture, what it was spent on, and what the owner may do with it. `fresh`: it was sold a moment ago. */
export function CertificateDialog({ id, fresh, businessName, onClose, onChanged }: {
    id: string; fresh: boolean; businessName: string; onClose: () => void; onChanged: () => void;
}) {
    const { t, locale } = useLanguage();
    const bizId = useDashboardBizId();
    const [card, setCard] = useState<GiftCertificateCard | null>(null);
    const [step, setStep] = useState<Step>('card');
    const [until, setUntil] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));
    // «наличные», «перевод (Mbank, O!Dengi, QR)»: the names of the banks keep their letters.
    const payment = ({ paymentMethod }: GiftCertificateCard) => t(`finance.payment.${paymentMethod}`).replace(/^./, (letter) => letter.toLowerCase());
    const day = (value: string) => certificateDay(value, locale);
    const moment = (value: string) => formatLocalizedDate(new Date(value), locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, 'en-GB');

    const read = useCallback(() => askCertificates<GiftCertificateCard>(`/api/dashboard/gift-certificates/${id}`, bizId), [id, bizId]);
    const show = useCallback((answer: Awaited<ReturnType<typeof read>>) => {
        if (answer.ok) setCard(answer.data);
        else setError(answer.message ?? t('certificates.loadError'));
    }, [t]);
    const load = async () => show(await read());
    useEffect(() => {
        let closed = false;
        void read().then((answer) => { if (!closed) show(answer); });
        return () => { closed = true; };
    }, [read, show]);

    const open = (next: Step) => {
        setError(null);
        setNotice(null);
        setStep(next);
        if (card) setUntil(addYear(card.validUntil));
        setReason('');
    };

    const act = async (action: 'extend' | 'reissue' | 'cancel', body: Record<string, unknown>, done: string) => {
        if (!card || busy) return;
        setBusy(true);
        setError(null);
        const answer = await askCertificates<GiftCertificate>(`/api/dashboard/gift-certificates/${id}/${action}`, bizId, { body: { version: card.version, ...body } });
        if (answer.ok) {
            setNotice(done);
            setStep('card');
        } else {
            setError(answer.message ?? t('certificates.actionError'));
        }
        // After a refusal too: somebody may have used the certificate or changed it in the meantime.
        await load();
        if (answer.ok) onChanged();
        setBusy(false);
    };

    const event = (row: GiftCertificateEvent) => {
        const amount = Math.abs(row.amount ?? 0);
        const key = row.kind === 'line' && (row.amount ?? 0) < 0 ? 'lineBack' : row.kind;
        return t(`certificates.event.${key}`).replace('{amount}', () => money(amount)).replace('{date}', () => (row.validUntil ? day(row.validUntil) : ''));
    };

    const back = <Button type="button" variant="outline" disabled={busy} onClick={() => { setError(null); setStep('card'); }}>{t('certificates.back')}</Button>;
    const title = fresh && !notice && step === 'card' ? t('certificates.sale.done')
        : step === 'reissue' ? t('certificates.reissue.title')
        : step === 'refund' && card ? t('certificates.refund.title').replace('{amount}', () => money(card.left))
        : step === 'extend' ? t('certificates.extend')
        : card ? t('certificates.card.title').replace('{amount}', () => money(card.amount)) : t('certificates.title');

    const footer = !card || step === 'card' ? undefined : (
        <div className="flex flex-wrap justify-end gap-2">
            {back}
            {step === 'extend' ? (
                <Button type="button" isLoading={busy} disabled={until <= card.validUntil} onClick={() => void act('extend', { validUntil: until }, t('certificates.extend.done'))}>{t('certificates.extend.submit')}</Button>
            ) : step === 'reissue' ? (
                <Button type="button" isLoading={busy} onClick={() => void act('reissue', {}, t('certificates.reissue.done'))}>{t('certificates.reissue.submit')}</Button>
            ) : (
                <Button
                    type="button" variant="danger" isLoading={busy} disabled={reason.trim().length < 3}
                    onClick={() => void act('cancel', { reason: reason.trim(), expectedRefund: card.left }, t('certificates.refund.done').replace('{amount}', () => money(card.left)))}
                >{t('certificates.refund.submit')}</Button>
            )}
        </div>
    );

    return (
        <Dialog open onClose={() => { if (!busy) onClose(); }} title={title} variant="sheet" size="lg" footer={footer}>
            <div className="space-y-4" data-testid="certificate-card">
                {error ? <AlertBanner variant="danger" compact message={error} /> : null}
                {notice ? <AlertBanner variant="success" compact message={notice} /> : null}
                {card && step === 'card' ? (
                    <>
                        {fresh && !notice ? <p className="text-[var(--text-primary)]">{t('certificates.sale.doneText')}</p> : null}
                        {/* A spent or expired one is not handed over again; extending brings the picture back. */}
                        {card.state === 'active' ? <CertificatePicture certificate={card} business={businessName} print /> : null}
                        <div>
                            <p className="type-section-title text-[var(--text-primary)]" data-testid="certificate-left">
                                {card.state === 'cancelled'
                                    ? t('certificates.card.refunded').replace('{amount}', () => money(card.refundAmount ?? 0))
                                    : t('certificates.leftOf').replace('{left}', () => money(card.left)).replace('{amount}', () => money(card.amount))}
                            </p>
                            <p className="type-caption text-[var(--text-secondary)]">
                                {[
                                    t(`certificates.state.${card.state}`), t('certificates.until').replace('{date}', () => day(card.validUntil)),
                                    `${t('certificates.code')} ${spellCertificateCode(card.code)}`,
                                ].join(' · ')}
                            </p>
                            <p className="type-caption text-[var(--text-secondary)]">
                                {t('certificates.card.sold').replace('{date}', () => moment(card.soldAt)).replace('{payment}', () => payment(card))}
                                {card.soldByName ? ` · ${t('certificates.card.soldBy').replace('{name}', () => card.soldByName!)}` : ''}
                            </p>
                            {card.cancelReason ? <p className="type-caption text-[var(--text-secondary)]">{t('certificates.card.reason').replace('{reason}', () => card.cancelReason!)}</p> : null}
                        </div>
                        {card.state === 'cancelled' ? null : (
                            <>
                                <div className="flex flex-wrap gap-2">
                                    {card.left > 0 ? <Button type="button" variant="outline" onClick={() => open('extend')}>{t('certificates.extend')}</Button> : null}
                                    {card.left > 0 ? <Button type="button" variant="outline" onClick={() => open('reissue')}>{t('certificates.reissue')}</Button> : null}
                                    {card.left > 0 ? <Button type="button" variant="outline" disabled={card.inOpenShift} onClick={() => open('refund')}>{t('certificates.refund')}</Button> : null}
                                </div>
                                {card.inOpenShift && card.left > 0 ? <p className="type-caption text-[var(--text-secondary)]">{t('certificates.refund.openShift')}</p> : null}
                            </>
                        )}
                        <section>
                            <h3 className="type-label text-[var(--text-primary)]">{t('certificates.card.uses')}</h3>
                            {card.uses.length === 0 ? <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('certificates.card.noUses')}</p> : (
                                <ul className="mt-1 divide-y divide-[var(--border-subtle)]">
                                    {card.uses.map((use) => (
                                        <li key={use.id} className="flex justify-between gap-3 py-2 text-sm">
                                            <span className="min-w-0 break-words text-[var(--text-primary)]">
                                                {use.serviceName || '—'}
                                                <span className="block text-xs text-[var(--text-secondary)]">{[day(use.date), use.staffName].filter(Boolean).join(' · ')}</span>
                                            </span>
                                            <span className="shrink-0 font-semibold text-[var(--text-primary)]">{money(use.amount)}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>
                        <section>
                            <h3 className="type-label text-[var(--text-primary)]">{t('certificates.card.events')}</h3>
                            <ul className="mt-1 space-y-1">
                                {card.events.map((row, index) => (
                                    <li key={`${row.at}-${index}`} className="text-sm text-[var(--text-secondary)]">
                                        {[moment(row.at), event(row), row.actorName ?? (row.staffName ? t('certificates.event.shiftOf').replace('{name}', () => row.staffName!) : null)].filter(Boolean).join(' · ')}
                                    </li>
                                ))}
                            </ul>
                        </section>
                    </>
                ) : null}
                {card && step === 'extend' ? (
                    <Input
                        type="date" label={t('certificates.extend.label')} value={until} min={addDays(card.validUntil, 1)}
                        max={addDays(new Date().toISOString().slice(0, 10), MAX_CERTIFICATE_DAYS - 1)} onChange={(change) => setUntil(change.target.value)}
                    />
                ) : null}
                {card && step === 'reissue' ? <p className="text-[var(--text-primary)]">{t('certificates.reissue.text')}</p> : null}
                {card && step === 'refund' ? (
                    <>
                        <p className="text-[var(--text-primary)]">{t('certificates.refund.text').replace('{payment}', () => payment(card))}</p>
                        <Input label={t('certificates.refund.reason')} helperText={t('certificates.refund.reasonHint')} maxLength={500} value={reason} onChange={(change) => setReason(change.target.value)} />
                    </>
                ) : null}
            </div>
        </Dialog>
    );
}
