'use client';

import { fillText } from '@shared-client/fillText';
import { certificateCode, spellCertificateCode, type GiftCertificatePage } from '@shared-client/giftCertificates';
import { createContext, useContext, useId, useState } from 'react';

import type { ShiftItem } from '../types';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { formatMoney } from '@/lib/finance/financeFormat';

/** The certificate whose QR the master has just opened (`?gift=CODE`), already checked by the page. */
export type OpenedCertificate = Pick<GiftCertificatePage, 'code' | 'left' | 'bizName'> & { /** Of the business whose shift is on screen. */ here: boolean };
export type CertificateAnswer = { ok: true; amount: number; left: number | null } | { ok: false; message: string | null };

type Value = {
    opened: OpenedCertificate | null;
    /** Saves the draft, then puts the certificate on this line; null takes it off. */
    set: (idx: number, code: string | null) => Promise<CertificateAnswer>;
};
/** The form of a line stands deep in the list and is memoized on its fields: the certificate reaches it from here. */
export const LineCertificateContext = createContext<Value | null>(null);

const hasCertificate = (item: ShiftItem) => Boolean(item.certificateId) || Number(item.certificateAmount ?? 0) > 0;

/** «Оплата сертификатом» in the form of one line of an open shift. */
export function LineCertificate({ item, idx, disabled }: { item: ShiftItem; idx: number; disabled: boolean }) {
    const { t, locale } = useLanguage();
    const context = useContext(LineCertificateContext);
    const panel = useId();
    const opened = context?.opened?.here ? context.opened : null;
    const [open, setOpen] = useState(Boolean(opened));
    const [typed, setTyped] = useState(opened ? spellCertificateCode(opened.code) : '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    if (!context) return null;

    const money = (value: number) => formatMoney(value, locale, (key, fallback) => t(key, fallback));
    const price = Math.max(0, (item.serviceAmount ?? 0) - (item.packageAmount ?? 0)) + (item.consumablesAmount ?? 0);

    const set = async (code: string | null) => {
        if (busy) return;
        setBusy(true);
        setError(null);
        setDone(null);
        const answer = await context.set(idx, code);
        setBusy(false);
        if (!answer.ok) setError(answer.message ?? t('certificates.line.failed'));
        else if (code) setDone(t('certificates.line.done').replace('{amount}', () => money(answer.amount)).replace('{left}', () => money(answer.left ?? 0)));
        else {
            setTyped('');
            setDone(t('certificates.line.removed'));
        }
    };
    const apply = () => {
        const code = certificateCode(typed);
        if (!code) setError(t('certificates.line.badCode'));
        else if (price <= 0) setError(t('certificates.line.noPrice'));
        else void set(code);
    };

    if (hasCertificate(item)) {
        const paid = Number(item.certificateAmount ?? 0);
        const rest = Math.max(0, Math.round((price - paid) * 100) / 100);
        return (
            <div className="space-y-2 rounded-lg border-2 border-[var(--border-default)] p-3" data-testid="line-certificate">
                <p className="text-sm font-semibold text-[var(--text-primary)]">{t('certificates.line.paid').replace('{amount}', () => money(paid))}</p>
                <p className="text-sm text-[var(--text-secondary)]">{rest > 0 ? t('certificates.line.rest').replace('{amount}', () => money(rest)) : t('certificates.line.restNone')}</p>
                {done ? <p className="text-sm text-[var(--status-success-text)]" role="status">{done}</p> : null}
                {error ? <AlertBanner variant="danger" compact message={error} /> : null}
                <Button type="button" size="sm" variant="outline" isLoading={busy} disabled={disabled} onClick={() => void set(null)}>{t('certificates.line.remove')}</Button>
            </div>
        );
    }
    return (
        <div className="space-y-2" data-testid="line-certificate">
            <Button type="button" size="sm" variant="outline" aria-expanded={open} aria-controls={panel} disabled={disabled} onClick={() => setOpen((was) => !was)}>{t('certificates.line.open')}</Button>
            {done ? <p className="text-sm text-[var(--status-success-text)]" role="status">{done}</p> : null}
            <div id={panel} hidden={!open} className="space-y-2">
                <Input
                    label={t('certificates.line.label')} helperText={t('certificates.line.hint')} value={typed} disabled={disabled || busy}
                    autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={200}
                    onChange={(event) => { setTyped(event.target.value); setError(null); }}
                />
                {error ? <AlertBanner variant="danger" compact message={error} /> : null}
                <Button type="button" isLoading={busy} disabled={disabled || !typed.trim()} onClick={apply}>{t('certificates.line.apply')}</Button>
            </div>
        </div>
    );
}

/** What the QR brought: how much is left, and where to take it off. */
export function OpenedCertificateBanner({ onClients }: { /** Null on the list of clients itself. */ onClients: (() => void) | null }) {
    const { t, locale } = useLanguage();
    const opened = useContext(LineCertificateContext)?.opened;
    if (!opened) return null;
    if (!opened.here) return <AlertBanner variant="warning" message={fillText(t('certificates.gift.otherBiz'), { name: opened.bizName })} />;
    const left = formatMoney(opened.left, locale, (key, fallback) => t(key, fallback));
    return (
        <AlertBanner
            variant="info"
            title={t('certificates.gift.ready').replace('{code}', spellCertificateCode(opened.code)).replace('{left}', () => left)}
            message={t('certificates.gift.readyText')}
            action={onClients ? <Button type="button" size="sm" variant="outline" onClick={onClients}>{t('certificates.gift.toClients')}</Button> : undefined}
        />
    );
}
