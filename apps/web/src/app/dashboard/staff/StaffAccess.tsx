'use client';

import { formatVisitDate } from '@shared-client/visitFormat';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { whatsAppHref } from '@/lib/businessContacts';
import type { StaffAccess as Access } from '@/lib/dashboardStaffReadService';
import { pagesChanged } from '@/lib/pagesChanged';

type Made = { link: string; expires_at: string };

const NOBODY: Access = { has_account: false, own: false, invited: false, link: null };

/**
 * How the master of this card gets into Kezek: a one-time link the owner sends themself (docs/api/STAFF_AND_FINANCE.md), shown once, right after it
 * is made. Without an account the master sees neither their bookings nor their schedule and cannot open the work screen of the reception.
 */
export function StaffAccess({ staff, bizName, access = NOBODY }: { staff: { id: string; name: string; phone: string | null }; bizName: string | null; access?: Access }) {
    const { t, locale } = useLanguage();
    const tz = useBusinessTimeZone();
    const [made, setMade] = useState<Made | null>(null);
    /** Taken back a moment ago; the page itself is read again after it. */
    const [takenBack, setTakenBack] = useState(false);
    const [busy, setBusy] = useState<'link' | 'cancel' | null>(null);
    const [copied, setCopied] = useState<boolean | null>(null);
    const [error, setError] = useState<string | null>(null);

    if (access.has_account) return <p className="text-[15px] text-[var(--text-primary)]">{t(access.own ? 'staff.access.own' : 'staff.access.linked')}</p>;

    const until = (text: string, iso: string) => text.replace('{date}', () => formatVisitDate(iso, locale, tz));
    const link = takenBack ? null : access.link;
    const waiting = !takenBack && (access.invited || access.link !== null);

    async function send<T>(what: 'link' | 'cancel'): Promise<T | null> {
        setBusy(what);
        setError(null);
        try {
            const response = await fetch(`/api/staff/${encodeURIComponent(staff.id)}/invitation/${what}`, { method: 'POST' });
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

    async function copy(text: string) {
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
        } catch {
            setCopied(false);
        }
    }

    const text = 'text-[15px] text-[var(--text-primary)]';
    const note = 'type-caption text-[var(--text-secondary)]';
    if (made) {
        const message = t('staff.access.message').replace('{name}', () => staff.name).replace('{business}', () => bizName ?? 'Kezek').replace('{link}', () => made.link);
        return (
            <div className="space-y-3" data-testid="staff-access">
                <p role="status" className={text}>{t('staff.access.ready')}</p>
                <div className="flex flex-wrap gap-2">
                    <a className={buttonStyles()} href={`${whatsAppHref(staff.phone ?? '')}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">{t('staff.access.whatsapp')}</a>
                    <Button type="button" variant="outline" onClick={() => void copy(made.link)}>{t('staff.access.copy')}</Button>
                </div>
                <p role="status" aria-live="polite" className={note}>{copied === null ? null : t(copied ? 'dashboard.bookingLink.copied' : 'dashboard.bookingLink.copyFailed')}</p>
                {copied === false ? <p className="select-all break-all rounded-[var(--radius-card)] border border-[var(--border-subtle)] px-3 py-2 text-sm text-[var(--text-primary)]">{made.link}</p> : null}
                <p className={note}>{until(t('staff.access.once'), made.expires_at)}</p>
            </div>
        );
    }
    return (
        <div className="space-y-3" data-testid="staff-access">
            <p className={text}>{link ? until(t('staff.access.waiting'), link.expires_at) : t(waiting ? 'staff.access.invited' : 'staff.access.none')}</p>
            <div className="flex flex-wrap gap-2">
                <Button type="button" variant={waiting ? 'outline' : 'primary'} disabled={busy !== null} isLoading={busy === 'link'} onClick={() => void make()}>
                    {t(link ? 'staff.access.renew' : 'staff.access.make')}
                </Button>
                {waiting ? <Button type="button" variant="ghost" disabled={busy !== null} isLoading={busy === 'cancel'} onClick={() => void takeBack()}>{t('staff.card.cancelInvitation')}</Button> : null}
            </div>
            {link ? <p className={note}>{t('staff.access.renewHint')}</p> : null}
            {error ? <AlertBanner variant="danger" message={error} compact /> : null}
            {waiting ? null : (
                <Link href={`/dashboard/staff/new?staff=${encodeURIComponent(staff.id)}`} className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--accent-text)] hover:underline">
                    {t('staff.access.find')}
                </Link>
            )}
        </div>
    );
}
