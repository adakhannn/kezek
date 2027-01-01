'use client';

import { fillText } from '@shared-client/fillText';
import { formatVisitDate } from '@shared-client/visitFormat';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { whatsAppHref } from '@/lib/businessContacts';
import type { StaffAccess as Access } from '@/lib/dashboardStaffReadService';
import { pagesChanged } from '@/lib/pagesChanged';

type Made = { link: string; expires_at: string };

const NOBODY: Access = { has_account: false, own: false, account: null, invited: false, link: null };
const COMMANDS = { link: 'invitation/link', cancel: 'invitation/cancel', detach: 'account/detach' } as const;
type Command = keyof typeof COMMANDS;
const TEXT = 'break-words text-[15px] text-[var(--text-primary)]';
const NOTE = 'type-caption text-[var(--text-secondary)]';

/**
 * How the master of this card gets into Kelchi: a one-time link the owner sends themself (docs/api/STAFF_AND_FINANCE.md), shown once, right after it
 * is made. Without an account the master sees neither their bookings nor their schedule and cannot open the work screen of the reception.
 * A linked card says whose account it is: the link may have been opened by another person, and the owner takes the card back here.
 */
export function StaffAccess({ staff, bizName, access = NOBODY, active = true }: {
    staff: { id: string; name: string; phone: string | null };
    bizName: string | null;
    access?: Access;
    /** False: the card is hidden, and its account cannot get in. */
    active?: boolean;
}) {
    const { t, locale } = useLanguage();
    const tz = useBusinessTimeZone();
    const [made, setMade] = useState<Made | null>(null);
    /** Taken back a moment ago; the page itself is read again after it. */
    const [takenBack, setTakenBack] = useState(false);
    /** What the card said when its account was taken off; the next link may bring another account to it. */
    const [detachedFrom, setDetachedFrom] = useState<Access | null>(null);
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState<Command | null>(null);
    const [copied, setCopied] = useState<boolean | null>(null);
    const [error, setError] = useState<string | null>(null);

    // «8 янв.» brings a dot of its own: the sentence does not end with two.
    const until = (text: string, iso: string) => text.replace('{date}', () => formatVisitDate(iso, locale, tz)).replace('..', '.');
    const link = takenBack ? null : access.link;
    const waiting = !takenBack && (access.invited || access.link !== null);
    const detached = detachedFrom !== null && (detachedFrom === access || !access.has_account);

    async function send<T>(what: Command): Promise<T | null> {
        setBusy(what);
        setError(null);
        try {
            const response = await fetch(`/api/staff/${encodeURIComponent(staff.id)}/${COMMANDS[what]}`, { method: 'POST' });
            const json = await response.json().catch(() => null) as { ok?: boolean; message?: string; data?: T } | null;
            if (response.ok && json?.ok && json.data) return json.data;
            setError(json?.message ?? t('staff.access.failed'));
        } catch {
            setError(t('staff.access.failed'));
        } finally {
            setBusy(null);
        }
        return null;
    }

    async function make() {
        const answer = await send<Made>('link');
        if (!answer) return;
        setMade(answer);
        setCopied(null);
        pagesChanged();
    }

    async function takeBack() {
        if (!await send('cancel')) return;
        setTakenBack(true);
        pagesChanged();
    }

    async function detach() {
        const answer = await send('detach');
        setAsking(false);
        if (!answer) return;
        setDetachedFrom(access);
        pagesChanged();
    }

    async function copy(text: string) {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
        } catch {
            setCopied(false);
        }
    }

    if (access.has_account && !detached) {
        if (access.own) return <p className={TEXT}>{t('staff.access.own')}</p>;
        const account = [access.account?.name, access.account?.contact].filter(Boolean).join(' · ');
        const question = t('staff.access.detachText').replace('{name}', () => staff.name);
        return (
            <div className="space-y-3" data-testid="staff-access">
                <p className={TEXT}>{t(active ? 'staff.access.linked' : 'staff.access.closed')}</p>
                {account ? <p className={TEXT}>{t('staff.access.account').replace('{account}', () => account)}</p> : null}
                {error ? <AlertBanner variant="danger" message={error} compact /> : null}
                <Button type="button" variant="outline" disabled={busy !== null} onClick={() => setAsking(true)}>{t('staff.access.detach')}</Button>
                <p className={NOTE}>{t('staff.access.detachHint')}</p>
                <ConfirmDialog
                    open={asking}
                    onClose={() => setAsking(false)}
                    onConfirm={() => void detach()}
                    title={t('staff.access.detachTitle')}
                    message={access.account?.administrator ? `${question}\n\n${t('staff.access.detachAdministrator')}` : question}
                    confirmLabel={t('staff.access.detach')}
                    cancelLabel={t('common.cancel', 'Отмена')}
                    confirmVariant="danger"
                    isLoading={busy === 'detach'}
                />
            </div>
        );
    }
    if (made) {
        const message = fillText(t('staff.access.message'), { name: staff.name, business: bizName ?? 'Kelchi', link: made.link });
        return (
            <div className="space-y-3" data-testid="staff-access">
                <p role="status" className={TEXT}>{t('staff.access.ready')}</p>
                <div className="flex flex-wrap gap-2">
                    <a className={buttonStyles()} href={`${whatsAppHref(staff.phone ?? '')}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">{t('staff.access.whatsapp')}</a>
                    <Button type="button" variant="outline" onClick={() => void copy(made.link)}>{t('staff.access.copy')}</Button>
                </div>
                <p role="status" aria-live="polite" className={NOTE}>{copied === null ? null : t(copied ? 'dashboard.bookingLink.copied' : 'dashboard.bookingLink.copyFailed')}</p>
                {copied === false ? <p className="select-all break-all rounded-[var(--radius-card)] border border-[var(--border-subtle)] px-3 py-2 text-sm text-[var(--text-primary)]">{made.link}</p> : null}
                <p className={NOTE}>{until(t('staff.access.once'), made.expires_at)}</p>
            </div>
        );
    }
    return (
        <div className="space-y-3" data-testid="staff-access">
            {detached ? <p role="status" className={TEXT}>{t('staff.access.detached')}</p> : null}
            <p className={TEXT}>{link ? until(t('staff.access.waiting'), link.expires_at) : t(waiting ? 'staff.access.invited' : 'staff.access.none')}</p>
            <div className="flex flex-wrap gap-2">
                <Button type="button" variant={waiting ? 'outline' : 'primary'} disabled={busy !== null} isLoading={busy === 'link'} onClick={() => void make()}>
                    {t(link ? 'staff.access.renew' : 'staff.access.make')}
                </Button>
                {waiting ? <Button type="button" variant="ghost" disabled={busy !== null} isLoading={busy === 'cancel'} onClick={() => void takeBack()}>{t('staff.card.cancelInvitation')}</Button> : null}
            </div>
            {link ? <p className={NOTE}>{t('staff.access.renewHint')}</p> : null}
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            {waiting ? null : (
                <Link href={`/dashboard/staff/new?staff=${encodeURIComponent(staff.id)}`} className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--accent-text)] hover:underline">
                    {t('staff.access.find')}
                </Link>
            )}
        </div>
    );
}
