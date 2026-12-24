'use client';

import { formatStaffName, getServiceName } from '@shared-client/i18n';
import { useState } from 'react';

import { useMyQueue } from './useMyQueue';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { PageHeader } from '@/components/ui/PageHeader';
import { SkeletonText } from '@/components/ui/Skeleton';
import { buttonStyles } from '@/components/ui/buttonStyles';
import {
    bookedAheadText,
    closedText,
    delayText,
    fill,
    isActiveEntry,
    pickEntry,
    ticketHeadline,
    ticketTime,
} from '@/lib/walkInQueue/clientQueueModel';

/**
 * «Моя очередь» (docs/WALK_IN_QUEUE.md §11): the place in big letters, the expected time in the salon's zone, the bookings by time that
 * come before, how late the master is, that today may not be enough, and how the client will hear that it is their turn
 * (with nothing to reach them: this page, or Telegram connected); the master, the branch and the services; «Мастер готов — подходите» on an accent background; a ticket closed
 * in the last 30 minutes says why; «Выйти из очереди». Reloads every 15 s while the tab is visible.
 */
export function MyQueueClient({ entryId }: { entryId?: string | null }) {
    const { t, locale } = useLanguage();
    const { items, error, reload } = useMyQueue({ poll: true });
    const [leaving, setLeaving] = useState(false);
    const [confirmLeave, setConfirmLeave] = useState(false);
    const [notice, setNotice] = useState<{ variant: 'success' | 'danger'; text: string } | null>(null);
    const entry = items ? pickEntry(items, entryId) : null;

    async function leave() {
        if (!entry) return;
        setLeaving(true);
        setNotice(null);
        try {
            const response = await fetch(`/api/queue/${encodeURIComponent(entry.id)}/leave`, { method: 'POST' });
            const payload = await response.json().catch(() => null) as { ok?: boolean; message?: string } | null;
            // After leaving, the closed ticket itself reads «Вы вышли из очереди».
            if (!response.ok || !payload?.ok) {
                setNotice({ variant: 'danger', text: typeof payload?.message === 'string' ? payload.message : t('queue.client.leave.error') });
            }
        } catch {
            setNotice({ variant: 'danger', text: t('queue.client.leave.error') });
        } finally {
            setLeaving(false);
            setConfirmLeave(false);
            void reload();
        }
    }

    const header = <PageHeader title={t('queue.client.ticket.title')} />;

    if (!items && error) {
        return <div className="space-y-6">{header}<AlertBanner variant="danger" message={t('queue.client.ticket.loadError')} /></div>;
    }
    if (!items) {
        return <div className="space-y-6" aria-busy="true">{header}<Card tone="client" padding="lg"><SkeletonText lines={4} /></Card></div>;
    }
    if (!entry) {
        return (
            <div className="space-y-6">
                {header}
                {notice ? <AlertBanner variant={notice.variant} message={notice.text} /> : null}
                <EmptyState
                    title={t('queue.client.ticket.emptyTitle')}
                    description={t('queue.client.ticket.emptyMessage')}
                    action={<Link href="/" className={buttonStyles({ variant: 'primary' })}>{t('queue.client.ticket.findSalon')}</Link>}
                />
            </div>
        );
    }

    const active = isActiveEntry(entry);
    const called = entry.status === 'called';
    const canLeave = called || entry.status === 'waiting';
    const time = ticketTime(entry);
    const facts = entry.status === 'waiting' ? [bookedAheadText(entry, t, locale), delayText(entry, t)].filter((text): text is string => text !== null) : [];
    const salonHref = entry.business?.slug ? `/b/${entry.business.slug}` : null;

    return (
        <div className="space-y-6">
            {header}
            <div aria-live="polite" className="space-y-3">
                {notice ? <AlertBanner variant={notice.variant} message={notice.text} /> : null}
                {error ? <AlertBanner variant="warning" compact message={t('queue.client.ticket.loadError')} /> : null}
            </div>
            <Card tone="client"
                variant="elevated"
                padding="lg"
                data-testid="my-queue-ticket"
                className={called ? 'border-[var(--accent-primary)] bg-[var(--surface-emphasis)]' : undefined}
            >
                <div aria-live="polite">
                    {active ? (
                        <>
                            <p className={`type-page-title ${called ? 'text-[var(--accent-primary)]' : 'text-[var(--text-primary)]'}`} data-testid="my-queue-headline">
                                {ticketHeadline(entry, t, locale)}
                            </p>
                            {time && entry.status === 'waiting' && entry.fits_today ? (
                                <p className="type-section-title mt-2 text-[var(--text-secondary)]">{fill(t('queue.client.ticket.eta'), { time })}</p>
                            ) : null}
                            {facts.map((text) => <p key={text} className="type-body mt-1 text-[var(--text-secondary)]">{text}</p>)}
                            {entry.status === 'waiting' && !entry.fits_today ? (
                                <AlertBanner variant="warning" compact className="mt-3" message={t('queue.client.ticket.notToday')} />
                            ) : null}
                            {entry.status === 'waiting' && (entry.told_by === 'app' || entry.told_by === 'telegram') ? (
                                <p className="type-body mt-3 text-[var(--text-secondary)]" data-testid="my-queue-told">
                                    {t(entry.told_by === 'app' ? 'queue.client.told.app' : 'queue.client.told.telegram')}
                                </p>
                            ) : null}
                            {entry.status === 'waiting' && entry.told_by === 'none' ? (
                                <AlertBanner
                                    variant="info"
                                    compact
                                    className="mt-3"
                                    message={t('queue.client.told.none')}
                                    action={(
                                        <Link href="/cabinet/profile#telegram-connection" className={buttonStyles({ variant: 'outline' })} data-testid="my-queue-connect-telegram">
                                            {t('queue.client.told.connect')}
                                        </Link>
                                    )}
                                />
                            ) : null}
                        </>
                    ) : (
                        <p className="type-section-title text-[var(--text-primary)]" data-testid="my-queue-closed">{closedText(entry, t)}</p>
                    )}
                </div>
                <dl className="mt-5 grid gap-3 sm:grid-cols-2">
                    {entry.staff?.name ? (
                        <div>
                            <dt className="type-caption text-[var(--text-muted)]">{t('queue.client.master')}</dt>
                            <dd className="type-label text-[var(--text-primary)]">{formatStaffName(entry.staff.name, locale)}</dd>
                        </div>
                    ) : null}
                    {entry.business?.name ? (
                        <div>
                            <dt className="type-caption text-[var(--text-muted)]">{t('queue.client.ticket.salon')}</dt>
                            <dd className="type-label text-[var(--text-primary)]">
                                {entry.business.name}
                                {entry.branch?.name ? ` · ${formatStaffName(entry.branch.name, locale)}` : ''}
                            </dd>
                            {entry.branch?.address ? <dd className="type-caption text-[var(--text-secondary)]">{entry.branch.address}</dd> : null}
                        </div>
                    ) : null}
                    {entry.services.length > 0 ? (
                        <div className="sm:col-span-2">
                            <dt className="type-caption text-[var(--text-muted)]">{t('queue.add.services', 'Услуги')}</dt>
                            <dd className="type-body text-[var(--text-primary)]">{entry.services.map((service) => getServiceName(service, locale)).join(', ')}</dd>
                        </div>
                    ) : null}
                </dl>
                <div className="mt-6 flex flex-wrap gap-2">
                    {canLeave ? (
                        <Button type="button" variant="outline" isLoading={leaving} onClick={() => setConfirmLeave(true)} data-testid="my-queue-leave">
                            {t('queue.client.leave.button')}
                        </Button>
                    ) : null}
                    {salonHref ? <Link href={salonHref} className={buttonStyles({ variant: active ? 'ghost' : 'primary' })}>{t('queue.client.ticket.openSalon')}</Link> : null}
                </div>
            </Card>
            <ConfirmDialog
                open={confirmLeave}
                onClose={() => setConfirmLeave(false)}
                onConfirm={() => void leave()}
                title={t('queue.client.leave.title')}
                message={t('queue.client.leave.message')}
                confirmLabel={t('queue.client.leave.confirm')}
                cancelLabel={t('queue.add.cancel', 'Отмена')}
                confirmVariant="danger"
                isLoading={leaving}
            />
        </div>
    );
}
