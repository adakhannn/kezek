'use client';

import { formatStaffName, getServiceName } from '@shared-client/i18n';
import { parseVisitClaim, type VisitClaimState } from '@shared-client/takeClient';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { SuccessCheck } from '@/components/ui/SuccessCheck';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { clockTime } from '@/lib/walkInQueue/clientQueueModel';

/** The client in the chair keeps the visit in their own account: history, a review, the next booking. Once: then nobody else can. */
export function VisitClient({ token, initial, signedIn }: { token: string; initial: VisitClaimState; signedIn: boolean }) {
    const { t, locale } = useLanguage();
    const [state, setState] = useState(initial);
    const [saving, setSaving] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);

    async function save() {
        setSaving(true);
        setProblem(null);
        try {
            const response = await fetch('/api/visit/claim', {
                method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
            });
            const json = (await response.json().catch(() => null)) as { ok?: boolean; data?: unknown; error?: string; message?: string } | null;
            if (json?.ok) setState(parseVisitClaim(json.data));
            else if (json?.error === 'visit_taken') setState({ status: 'taken' });
            else if (json?.error === 'visit_link_old') setState({ status: 'old' });
            else setProblem(json?.message || t('queue.visit.failed'));
        } catch {
            setProblem(t('queue.visit.failed'));
        } finally {
            setSaving(false);
        }
    }

    const shown = state.status === 'open' || state.status === 'yours' ? state : null;
    const own = state.status === 'open' && state.own_visit;
    const title = state.status === 'open' ? (own ? 'queue.visit.own' : 'queue.visit.open')
        : state.status === 'yours' ? 'queue.visit.yours' : state.status === 'taken' ? 'queue.visit.taken' : 'queue.visit.old';
    const words = state.status === 'open' ? (own ? 'queue.visit.ownText' : 'queue.visit.openText')
        : state.status === 'yours' ? 'queue.visit.yoursText' : state.status === 'taken' ? 'queue.visit.takenText' : 'queue.visit.oldText';

    return (
        <div className="mx-auto w-full max-w-md px-4 py-8" data-testid="visit-link" data-status={own ? 'own' : state.status}>
            <Card tone="client" padding="lg">
                <div aria-live="polite" className="space-y-4">
                    {state.status === 'yours' ? <SuccessCheck size={56} /> : null}
                    <h1 className="type-page-title text-[var(--text-primary)]">{t(title)}</h1>
                    {shown ? (
                        <div className="rounded-[var(--radius-md)] bg-[var(--surface-raised)] px-3 py-2.5">
                            <p className="type-label text-[var(--text-primary)]">{shown.services.map((service) => getServiceName(service, locale)).join(', ')}</p>
                            <p className="type-body text-[var(--text-secondary)]">{formatStaffName(shown.staff_name, locale)} · {clockTime(shown.start_at, shown.tz)}</p>
                            <p className="type-body text-[var(--text-secondary)]">{shown.business.name}</p>
                        </div>
                    ) : null}
                    <p className="type-body text-[var(--text-secondary)]">{t(words)}</p>
                    {problem ? <AlertBanner compact variant="danger" message={problem} /> : null}
                    {state.status === 'open' && !own ? (
                        <>
                            {signedIn
                                ? <Button type="button" size="lg" fullWidth isLoading={saving} onClick={() => void save()} data-testid="visit-save">{t('queue.visit.save')}</Button>
                                : <Link href={`/auth/sign-in?redirect=${encodeURIComponent(`/v/${token}`)}`} className={buttonStyles({ size: 'lg', fullWidth: true })} data-testid="visit-sign-in">{t('queue.visit.signIn')}</Link>}
                            <p className="type-caption text-[var(--text-muted)]">{t('queue.visit.privacy')}</p>
                        </>
                    ) : null}
                    {state.status === 'yours' ? (
                        <div className="flex flex-col gap-2">
                            {state.business.slug ? <Link href={`/b/${state.business.slug}`} className={buttonStyles({ fullWidth: true })} data-testid="visit-again">{t('queue.visit.again')}</Link> : null}
                            <Link href="/cabinet/bookings" className={buttonStyles({ variant: 'outline', fullWidth: true })}>{t('queue.visit.bookings')}</Link>
                        </div>
                    ) : null}
                </div>
            </Card>
        </div>
    );
}
