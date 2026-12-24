'use client';

import { useQueueAvailability } from './useQueueAvailability';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import Link from '@/components/ui/IntentLink';
import { queueBranches } from '@/lib/walkInQueue/clientQueueModel';

/** «Время», today: the branch also takes people without a booking now, and for somebody nearby that may be sooner than the first free time. */
export function QueueHint({ bizId, slug, branchId }: { bizId: string; slug: string; branchId: string }) {
    const { t } = useLanguage();
    const open = queueBranches(useQueueAvailability(bizId)).some((branch) => branch.branch_id === branchId);
    if (!open) return null;
    return (
        <p className="kz-type-caption text-[var(--text-secondary)]" data-testid="booking-queue-hint">
            {t('queue.client.hint.today')}{' '}
            <Link href={`/b/${encodeURIComponent(slug)}?queue=1#queue`} className="font-semibold text-[var(--accent-text)] hover:underline">{t('queue.client.join')}</Link>
        </p>
    );
}
