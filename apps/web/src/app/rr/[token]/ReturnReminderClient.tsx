'use client';

import {
    isReturnReminderToken,
    type ReturnReminderOpenView,
    type ReturnReminderOptOutResponse,
    type ReturnReminderOptOutScope,
    type ReturnReminderView,
} from '@shared-client/returnReminders';
import { clsx } from 'clsx';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { lastVisitLine, returnReminderSentence } from '@/app/_components/returnReminders/returnRemindersView';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { jsonInit, suppliesFetch as apiFetch } from '@/lib/supplies/suppliesView';

type Phase = { kind: 'loading' } | { kind: 'invalid' } | { kind: 'error' } | { kind: 'open'; view: ReturnReminderOpenView };

/** Reads the link: a malformed token, an expired link and a switched-off feature all read as «больше не действует». */
async function readView(token: string): Promise<Phase> {
    if (!isReturnReminderToken(token)) return { kind: 'invalid' };
    const result = await apiFetch<ReturnReminderView>('/api/return-reminders/view', jsonInit('POST', { token }));
    if (result.ok) return result.data?.state === 'open' ? { kind: 'open', view: result.data } : { kind: 'invalid' };
    if (result.status === 503 && result.error === 'return_reminder_busy') return { kind: 'error' };
    if (result.status === 503 || result.status === 404 || result.status === 400) return { kind: 'invalid' };
    return { kind: 'error' };
}

/**
 * «Прошло 4 недели после «Стрижка» у мастера Азамат в Barber X. Записаться снова?», the last visit date,
 * a big «Записаться» (the «Записаться снова» preset, `rebook.webPath`; guests book without signing in) and
 * «Больше не напоминать»: from this salon or from every salon. Viewing writes nothing.
 */
export function ReturnReminderClient({ token, stop = false }: { token: string; stop?: boolean }) {
    const { t, locale } = useLanguage();
    const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
    const [optedOut, setOptedOut] = useState<'none' | ReturnReminderOptOutScope>('none');
    const [justStopped, setJustStopped] = useState(false);
    const [busy, setBusy] = useState<ReturnReminderOptOutScope | null>(null);
    const [error, setError] = useState<string | null>(null);
    const stopRef = useRef<HTMLDivElement>(null);

    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let alive = true;
        void readView(token).then((next) => {
            if (!alive) return;
            if (next.kind === 'open') setOptedOut(next.view.optedOut);
            setPhase(next);
        });
        return () => {
            alive = false;
        };
    }, [token, attempt]);

    const retry = useCallback(() => {
        setPhase({ kind: 'loading' });
        setAttempt((value) => value + 1);
    }, []);

    useEffect(() => {
        if (stop && phase.kind === 'open') stopRef.current?.scrollIntoView?.({ block: 'center' });
    }, [stop, phase.kind]);

    async function optOut(scope: ReturnReminderOptOutScope) {
        setBusy(scope);
        setError(null);
        const result = await apiFetch<ReturnReminderOptOutResponse>('/api/return-reminders/opt-out', jsonInit('POST', { token, scope }));
        setBusy(null);
        if (result.ok && result.data?.state === 'opted_out') {
            setOptedOut(scope === 'all' || optedOut === 'all' ? 'all' : 'business');
            setJustStopped(true);
            return;
        }
        if (result.ok && result.data?.state === 'invalid') {
            setPhase({ kind: 'invalid' });
            return;
        }
        setError(t('returnReminders.page.error'));
    }

    if (phase.kind === 'loading') {
        return (
            <div className="mx-auto w-full max-w-[32rem] px-4 py-10" aria-busy="true" data-testid="return-reminder-loading">
                <Skeleton className="h-64 w-full rounded-[var(--radius-card)]" />
            </div>
        );
    }

    if (phase.kind === 'invalid') {
        return (
            <div className="mx-auto w-full max-w-[32rem] px-4 py-10">
                <Card tone="client" variant="elevated" padding="lg" data-testid="return-reminder-invalid">
                    <h1 className="type-section-title text-[var(--text-primary)]">{t('returnReminders.page.invalid')}</h1>
                    <p className="type-body mt-2 text-[var(--text-secondary)]">{t('returnReminders.page.invalidHint')}</p>
                    <Link href="/" className="type-label mt-4 inline-block text-[var(--accent)] underline hover:no-underline">
                        {t('returnReminders.page.toHome')}
                    </Link>
                </Card>
            </div>
        );
    }

    if (phase.kind === 'error') {
        return (
            <div className="mx-auto w-full max-w-[32rem] px-4 py-10" role="alert" data-testid="return-reminder-error">
                <EmptyState
                    title={t('common.loadFailed.title')}
                    description={t('common.loadFailed.message')}
                    action={<Button variant="outline" onClick={retry}>{t('common.loadFailed.retry')}</Button>}
                />
            </div>
        );
    }

    const { view } = phase;
    return (
        <div className="mx-auto w-full max-w-[32rem] px-4 py-10">
            <Card tone="client" variant="elevated" padding="lg" data-testid="return-reminder">
                <p className="type-caption text-[var(--text-secondary)]">{[view.businessName, view.branchName].filter(Boolean).join(' · ')}</p>
                <h1 className="type-section-title mt-1 text-[var(--text-primary)]" data-testid="return-reminder-text">
                    {returnReminderSentence(view, locale, t)} {t('returnReminders.page.question')}
                </h1>
                <p className="type-caption mt-2 text-[var(--text-secondary)]" data-testid="return-reminder-last-visit">{lastVisitLine(view, locale, t)}</p>

                <div className="mt-5">
                    {view.rebook ? (
                        <Link href={view.rebook.webPath} className={buttonStyles({ size: 'lg', fullWidth: true })} data-testid="return-reminder-book">
                            {t('returnReminders.page.book')}
                        </Link>
                    ) : (
                        <p className="type-body text-[var(--text-secondary)]" data-testid="return-reminder-no-booking">{t('returnReminders.page.noBooking')}</p>
                    )}
                </div>

                <div
                    id="stop"
                    ref={stopRef}
                    className={clsx(
                        'mt-6 border-t border-[var(--border-subtle)] pt-4',
                        stop && 'rounded-[var(--radius-card)] bg-[var(--surface-raised)] px-3 pb-3',
                    )}
                    data-testid="return-reminder-stop"
                    data-highlighted={stop ? 'true' : 'false'}
                >
                    <h2 className="type-label text-[var(--text-primary)]">{t('returnReminders.page.stop')}</h2>
                    {error ? <AlertBanner variant="danger" message={error} compact className="mt-2" /> : null}
                    {justStopped ? (
                        <p className="type-body mt-2 text-[var(--text-primary)]" role="status" data-testid="return-reminder-stopped">
                            {t('returnReminders.page.stopped')}
                        </p>
                    ) : optedOut !== 'none' ? (
                        <p className="type-caption mt-2 text-[var(--text-secondary)]" data-testid="return-reminder-opted-out">
                            {t(optedOut === 'all' ? 'returnReminders.page.stoppedAll' : 'returnReminders.page.stoppedBusiness')}
                        </p>
                    ) : null}
                    {optedOut !== 'all' ? (
                        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                            {optedOut === 'none' ? (
                                <Button variant="outline" size="sm" onClick={() => void optOut('business')} isLoading={busy === 'business'} disabled={busy !== null} data-testid="return-reminder-stop-business">
                                    {t('returnReminders.page.stopBusiness')}
                                </Button>
                            ) : null}
                            <Button variant="ghost" size="sm" onClick={() => void optOut('all')} isLoading={busy === 'all'} disabled={busy !== null} data-testid="return-reminder-stop-all">
                                {t('returnReminders.page.stopAll')}
                            </Button>
                        </div>
                    ) : null}
                </div>
            </Card>
        </div>
    );
}
