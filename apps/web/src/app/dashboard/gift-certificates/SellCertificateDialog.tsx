'use client';

import {
    CERTIFICATE_PAYMENTS, CERTIFICATE_SUMS, MAX_CERTIFICATE_NAME, parseCertificateSum, type CertificatePayment, type GiftCertificate,
} from '@shared-client/giftCertificates';
import { useEffect, useId, useRef, useState } from 'react';

import { askCertificates, newSaleKey } from './certificatesClient';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useDashboardBizId } from '@/app/dashboard/components/DashboardBizContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { Select } from '@/components/ui/Select';
import { formatMoney } from '@/lib/finance/financeFormat';

type Branch = { id: string; name: string; is_active?: boolean };

/** «Продать сертификат»: the sum, for whom, from whom, how it was paid. The business took the money itself. */
export function SellCertificateDialog({ onClose, onSold }: { onClose: () => void; onSold: (certificate: GiftCertificate) => void }) {
    const { t, locale } = useLanguage();
    const bizId = useDashboardBizId();
    const sumLabel = useId();
    const [chosen, setChosen] = useState<string>(String(CERTIFICATE_SUMS[1]));
    const [own, setOwn] = useState('');
    const [recipient, setRecipient] = useState('');
    const [giver, setGiver] = useState('');
    const [payment, setPayment] = useState<CertificatePayment>('cash');
    const [branches, setBranches] = useState<Branch[]>([]);
    const [branchId, setBranchId] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // One key for one certificate: pressing again after a lost answer shows the one already sold. Other details are another certificate.
    const attempt = useRef<{ body: string; key: string } | null>(null);

    useEffect(() => {
        let closed = false;
        void askCertificates<Branch[]>('/api/dashboard/branches/list', bizId).then((answer) => {
            if (!closed && answer.ok && Array.isArray(answer.data)) setBranches(answer.data.filter((branch) => branch.is_active !== false));
        });
        return () => { closed = true; };
    }, [bizId]);

    const amount = chosen === 'own' ? parseCertificateSum(own) : Number(chosen);
    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));
    const needsBranch = branches.length > 1;
    const ready = amount !== null && (!needsBranch || branchId !== '');

    const sell = async () => {
        if (!ready || busy) return;
        setBusy(true);
        setError(null);
        const sale = { amount, paymentMethod: payment, branchId: branchId || null, recipientName: recipient.trim() || null, giverName: giver.trim() || null };
        const body = JSON.stringify(sale);
        if (attempt.current?.body !== body) attempt.current = { body, key: newSaleKey() };
        const answer = await askCertificates<{ certificate: GiftCertificate }>('/api/dashboard/gift-certificates', bizId, { body: sale, key: attempt.current.key });
        setBusy(false);
        if (answer.ok) onSold(answer.data.certificate);
        else setError(answer.message ?? t('certificates.actionError'));
    };

    return (
        <Dialog
            open
            onClose={() => { if (!busy) onClose(); }}
            title={t('certificates.sale.title')}
            variant="sheet"
            size="md"
            footer={(
                <Button type="button" fullWidth isLoading={busy} disabled={!ready} onClick={() => void sell()} data-testid="certificate-sell">
                    {amount === null ? t('certificates.sale.submitEmpty') : t('certificates.sale.submit').replace('{amount}', () => money(amount))}
                </Button>
            )}
        >
            <div className="space-y-4">
                <div>
                    <p id={sumLabel} className="type-label mb-2 text-[var(--text-secondary)]">{t('certificates.sale.sum')}</p>
                    <SegmentedControl
                        ariaLabel={t('certificates.sale.sum')}
                        fullWidth
                        options={[...CERTIFICATE_SUMS.map((value) => ({ value: String(value), label: new Intl.NumberFormat('ru-RU').format(value) })), { value: 'own', label: t('certificates.sale.own') }]}
                        value={chosen}
                        onChange={setChosen}
                        wrap
                    />
                </div>
                {chosen === 'own' ? (
                    <Input
                        label={t('certificates.sale.ownLabel')}
                        inputMode="numeric"
                        value={own}
                        onChange={(event) => setOwn(event.target.value)}
                        helperText={t('certificates.sale.ownHint')}
                        error={own.trim() && amount === null ? t('certificates.sale.ownHint') : undefined}
                    />
                ) : null}
                <Input label={t('certificates.sale.recipient')} helperText={t('certificates.sale.recipientHint')} maxLength={MAX_CERTIFICATE_NAME} value={recipient} onChange={(event) => setRecipient(event.target.value)} />
                <Input label={t('certificates.sale.giver')} maxLength={MAX_CERTIFICATE_NAME} value={giver} onChange={(event) => setGiver(event.target.value)} />
                <div>
                    <p className="type-label mb-2 text-[var(--text-secondary)]">{t('certificates.sale.payment')}</p>
                    <SegmentedControl
                        ariaLabel={t('certificates.sale.payment')}
                        fullWidth
                        options={CERTIFICATE_PAYMENTS.map((value) => ({ value, label: t(`finance.payment.${value}`) }))}
                        value={payment}
                        onChange={setPayment}
                        wrap
                    />
                </div>
                {needsBranch ? (
                    <Select label={t('certificates.sale.branch')} value={branchId} onChange={(event) => setBranchId(event.target.value)}>
                        <option value="">{t('certificates.sale.branchPick')}</option>
                        {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                    </Select>
                ) : null}
                <p className="type-caption text-[var(--text-secondary)]">{t('certificates.sale.terms')}</p>
                {error ? <AlertBanner variant="danger" compact message={error} /> : null}
            </div>
        </Dialog>
    );
}
