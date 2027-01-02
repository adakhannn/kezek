'use client';

import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { QrFrame } from '@/components/share/QrFrame';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

/**
 * «QR для отзыва» on a visit that has begun (audit P28): the client scans it at the chair and rates the visit on /r/<token>
 * without signing in. Each press asks the server for a fresh link (at most five a visit, each for 14 days).
 */
export function ReviewQrButton({ bookingId }: { bookingId: string }) {
    const { t } = useLanguage();
    const [open, setOpen] = useState(false);
    const [state, setState] = useState<{ kind: 'busy' } | { kind: 'ready'; url: string } | { kind: 'failed'; message: string } | null>(null);

    async function show() {
        setOpen(true);
        setState({ kind: 'busy' });
        try {
            const response = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/review-link`, { method: 'POST' });
            const json = (await response.json().catch(() => null)) as { ok?: boolean; data?: { url?: string }; message?: string } | null;
            if (json?.ok && json.data?.url) setState({ kind: 'ready', url: json.data.url });
            else setState({ kind: 'failed', message: json?.message || t('staff.reviewQr.error') });
        } catch {
            setState({ kind: 'failed', message: t('staff.reviewQr.error') });
        }
    }

    return (
        <>
            <Button type="button" variant="outline" size="sm" className="w-full sm:w-auto" onClick={() => void show()} data-testid="review-qr-button">
                {t('staff.reviewQr.button')}
            </Button>
            <Dialog open={open} onClose={() => setOpen(false)} title={t('staff.reviewQr.title')}>
                {state?.kind === 'busy' ? <p role="status" className="type-body text-[var(--text-secondary)]">{t('staff.reviewQr.loading')}</p> : null}
                {state?.kind === 'failed' ? <p role="alert" className="type-body text-[var(--status-danger)]">{state.message}</p> : null}
                {state?.kind === 'ready' ? (
                    <div className="flex flex-col items-center gap-3 text-center">
                        <QrFrame url={state.url} label={t('staff.reviewQr.title')} />
                        <p className="type-body text-[var(--text-primary)]">{t('staff.reviewQr.hint')}</p>
                        <p className="type-caption break-all text-[var(--text-muted)]">{state.url}</p>
                    </div>
                ) : null}
            </Dialog>
        </>
    );
}
