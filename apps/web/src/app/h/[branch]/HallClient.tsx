'use client';

import { formatStaffName } from '@shared-client/i18n';
import { useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { QueueJoinForm } from '@/app/b/[slug]/queue/QueueJoinForm';
import { QUEUE_OPEN_PARAM } from '@/app/b/[slug]/queue/WalkInQueueBlock';
import { useQueueAvailability } from '@/app/b/[slug]/queue/useQueueAvailability';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import type { Hall } from '@/lib/hallPage';
import { queueBranches } from '@/lib/walkInQueue/clientQueueModel';

/**
 * «Сейчас» joins the live queue of this branch, where the clients may join it and a master is on shift; elsewhere the client is sent to the
 * master, who takes them with «Принять клиента». «На время» is the ordinary booking.
 */
export function HallClient({ hall, signedIn }: { hall: Hall; signedIn: boolean }) {
    const { t, locale } = useLanguage();
    const offered = queueBranches(useQueueAvailability(hall.bizId)).find(({ branch_id }) => branch_id === hall.branch.id);
    // Back from sign-in the form is open at once. Safe for hydration: nothing of it is drawn before the availability.
    const [open, setOpen] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get(QUEUE_OPEN_PARAM) === '1');
    const joins = offered !== undefined;
    const signInHref = `/auth/sign-in?redirect=${encodeURIComponent(`/h/${hall.branch.id}?${QUEUE_OPEN_PARAM}=1`)}`;

    return (
        <div className="mx-auto w-full max-w-xl space-y-4 px-4 py-8" data-testid="hall">
            <header className="space-y-1">
                {hall.several ? <p className="type-label text-[var(--text-secondary)]">{formatStaffName(hall.branch.name, locale)}</p> : null}
                <h1 className="type-page-title text-[var(--text-primary)]">{t('queue.hall.title')}</h1>
                <p className="type-body text-[var(--text-secondary)]">{t('queue.hall.lead').replace('{name}', () => hall.name)}</p>
            </header>
            <Card tone="client" variant="elevated" padding="lg" data-testid="hall-now" data-joins={joins}>
                <h2 className="type-section-title text-[var(--text-primary)]">{t('queue.hall.now')}</h2>
                <p className="type-body mt-1 text-[var(--text-secondary)]">{t(joins ? 'queue.hall.nowText' : 'queue.hall.ask')}</p>
                {joins && !signedIn ? (
                    <>
                        <p className="type-caption mt-1 text-[var(--text-muted)]">{t('queue.hall.nowSignIn')}</p>
                        <Link href={signInHref} className={buttonStyles({ size: 'lg', fullWidth: true, className: 'mt-4' })} data-testid="hall-sign-in">{t('queue.hall.nowButton')}</Link>
                    </>
                ) : null}
                {joins && signedIn && !open ? <Button type="button" size="lg" fullWidth className="mt-4" onClick={() => setOpen(true)} data-testid="hall-now-open">{t('queue.hall.nowButton')}</Button> : null}
                {joins && signedIn && open ? (
                    <QueueJoinForm
                        slug={hall.slug}
                        timezone={hall.timezone}
                        branches={[{ ...hall.branch, needs_location: offered.needs_location }]}
                        services={hall.services}
                        staff={hall.staff}
                        onCancel={() => setOpen(false)}
                    />
                ) : null}
            </Card>
            <Card tone="client" variant="elevated" padding="lg" data-testid="hall-time">
                <h2 className="type-section-title text-[var(--text-primary)]">{t('queue.hall.time')}</h2>
                <p className="type-body mt-1 text-[var(--text-secondary)]">{t(hall.bookable ? 'queue.hall.timeText' : 'queue.hall.closed')}</p>
                {hall.bookable ? <Link href={hall.bookHref} className={buttonStyles({ size: 'lg', fullWidth: true, variant: joins ? 'outline' : 'primary', className: 'mt-4' })} data-testid="hall-time-open">{t('queue.hall.timeButton')}</Link> : null}
            </Card>
        </div>
    );
}
