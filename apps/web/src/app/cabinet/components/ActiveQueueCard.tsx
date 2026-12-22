'use client';


import { useMyQueue } from '../queue/useMyQueue';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { fill, isActiveEntry, ticketHeadline, ticketTime } from '@/lib/walkInQueue/clientQueueModel';

/** The active ticket as the first card of «Мои записи» with the «Очередь» label (docs/WALK_IN_QUEUE.md §11). */
export default function ActiveQueueCard() {
    const { t, locale } = useLanguage();
    const { items } = useMyQueue({ poll: false });
    const entry = items?.find(isActiveEntry);
    if (!entry) return null;
    const time = ticketTime(entry);
    return (
        <Link href={`/cabinet/queue?entry=${encodeURIComponent(entry.id)}`} className="block" data-testid="active-queue-card" aria-label={`${t('queue.client.openTicket')}: ${t('queue.client.card.hint')}`}>
            <Card tone="client" variant="elevated" padding="lg" className={entry.status === 'called' ? 'border-[var(--accent-primary)] bg-[var(--surface-emphasis)]' : undefined}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <p className="type-section-title text-[var(--text-primary)]">{ticketHeadline(entry, t, locale)}</p>
                        <p className="type-caption mt-1 text-[var(--text-secondary)]">
                            {[entry.business?.name, entry.staff?.name, entry.status === 'waiting' && time ? fill(t('queue.client.ticket.eta'), { time }) : null]
                                .filter(Boolean).join(' · ')}
                        </p>
                    </div>
                    <Badge variant="accent">{t('queue.client.cabinetLabel')}</Badge>
                </div>
            </Card>
        </Link>
    );
}
