'use client';

import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { QrFrame } from '@/components/share/QrFrame';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

type State = { kind: 'busy' } | { kind: 'ready'; url: string } | { kind: 'failed'; message: string };

/**
 * «QR визита» (docs/WALK_IN_QUEUE.md §17): the client in the chair scans it, signs in and keeps this visit. It opens by itself right
 * after «Принять клиента» (`openNow`); every opening asks for a new key, and the former one stops working.
 */
export function VisitQrButton({ entryId, openNow, request, keptBy }: {
    entryId: string;
    openNow: boolean;
    request: typeof fetch;
    /** The client has taken the visit meanwhile: their name. */
    keptBy: string | null;
}) {
    const { t } = useLanguage();
    const [open, setOpen] = useState(openNow);
    const [asked, setAsked] = useState(openNow ? 1 : 0);
    const [state, setState] = useState<State>({ kind: 'busy' });
    useEffect(() => {
        if (asked === 0) return undefined;
        let alive = true;
        request(`/api/staff/queue/${encodeURIComponent(entryId)}/visit-link`, { method: 'POST' })
            .then(async (response) => (await response.json().catch(() => null)) as { ok?: boolean; data?: { url?: string }; message?: string } | null)
            .then((json): State => (json?.ok && json.data?.url ? { kind: 'ready', url: json.data.url } : { kind: 'failed', message: json?.message || t('queue.visitQr.error') }))
            .catch((): State => ({ kind: 'failed', message: t('queue.visitQr.error') }))
            .then((next) => { if (alive) setState(next); });
        return () => { alive = false; };
        // The words of a failure are written once: another language does not ask for another key.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [asked, entryId, request]);
    const show = () => {
        setState({ kind: 'busy' });
        setOpen(true);
        setAsked((count) => count + 1);
    };

    return (
        <>
            {keptBy === null ? <Button type="button" size="sm" variant="outline" onClick={show} data-testid="visit-qr-button">{t('queue.visitQr.button')}</Button> : null}
            <Dialog open={open} onClose={() => setOpen(false)} title={t('queue.visitQr.title')}>
                <div aria-live="polite" className="flex flex-col items-center gap-3 text-center">
                    {keptBy !== null ? <p className="type-section-title text-[var(--text-primary)]" data-testid="visit-qr-kept">{t('queue.visitQr.done').replace('{name}', () => keptBy)}</p>
                        : state.kind === 'busy' ? <p className="type-body text-[var(--text-secondary)]">{t('queue.visitQr.loading')}</p>
                            : state.kind === 'failed' ? <p role="alert" className="type-body text-[var(--status-danger)]">{state.message}</p> : (
                                <>
                                    <QrFrame url={state.url} label={t('queue.visitQr.title')} />
                                    <p className="type-body text-[var(--text-primary)]">{t('queue.visitQr.hint')}</p>
                                    <p className="type-caption text-[var(--text-secondary)]">{t('queue.visitQr.skip')}</p>
                                </>
                            )}
                </div>
            </Dialog>
        </>
    );
}
