'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { QueueJoinForm, type QueueJoinBranch, type QueueJoinService, type QueueJoinStaff } from './QueueJoinForm';
import { useQueueAvailability } from './useQueueAvailability';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { queueBranches } from '@/lib/walkInQueue/clientQueueModel';

/** The link back from sign-in, and the one of «Время», open the form at once. */
export const QUEUE_OPEN_PARAM = 'queue';

/**
 * «Живая очередь» on the salon page (docs/WALK_IN_QUEUE.md §11). Shown only when the
 * salon lets clients queue and a branch has a master on shift (GET /api/queue/availability); hidden while it
 * loads and on any error. Joining needs an account: a signed-out visitor goes to sign-in and comes back.
 */
export function WalkInQueueBlock({
    bizId,
    slug,
    timezone,
    branches,
    services,
    staff,
    signedIn,
}: {
    bizId: string;
    slug: string;
    timezone: string | null | undefined;
    branches: QueueJoinBranch[];
    services: QueueJoinService[];
    staff: QueueJoinStaff[];
    signedIn: boolean;
}) {
    const { t } = useLanguage();
    const availability = useQueueAvailability(bizId);
    // Back from sign-in (?queue=1) the form is open at once. Safe for hydration: nothing renders before availability.
    const [asked] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get(QUEUE_OPEN_PARAM) === '1');
    const [open, setOpen] = useState(asked);
    const card = useRef<HTMLDivElement>(null);

    const openBranches = useMemo(() => {
        const offered = new Map(queueBranches(availability).map((branch) => [branch.branch_id, branch]));
        return branches
            .filter((branch) => offered.has(branch.id))
            .map((branch) => ({ ...branch, needs_location: offered.get(branch.id)?.needs_location === true }));
    }, [availability, branches]);

    // Who came for the queue sees it: the block is not on the page yet when the browser looks for #queue.
    const shown = openBranches.length > 0;
    useEffect(() => {
        if (asked && shown) card.current?.scrollIntoView?.({ block: 'start' });
    }, [asked, shown]);

    if (!shown) return null;

    const signInHref = `/auth/sign-in?redirect=${encodeURIComponent(`/b/${slug}?${QUEUE_OPEN_PARAM}=1`)}`;

    return (
        <Card ref={card} tone="client" variant="elevated" padding="lg" id="queue" className="scroll-mt-32" data-testid="walk-in-queue-block">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                    <h2 className="type-section-title text-[var(--text-primary)]">{t('queue.workspace.title', 'Живая очередь')}</h2>
                    <p className="type-caption mt-1 text-[var(--text-secondary)]">{t('queue.client.entry.caption')}</p>
                    {!signedIn ? <p className="type-caption mt-1 text-[var(--text-muted)]">{t('queue.client.signIn')}</p> : null}
                </div>
                {!signedIn ? (
                    <Link href={signInHref} className={buttonStyles({ variant: 'primary' })} data-testid="walk-in-queue-sign-in">
                        {t('queue.client.signInButton')}
                    </Link>
                ) : !open ? (
                    <button type="button" className={buttonStyles({ variant: 'primary' })} onClick={() => setOpen(true)} data-testid="walk-in-queue-open">
                        {t('queue.client.join')}
                    </button>
                ) : null}
            </div>
            {signedIn && open ? (
                <QueueJoinForm
                    slug={slug}
                    timezone={timezone}
                    branches={openBranches}
                    services={services}
                    staff={staff}
                    onCancel={() => setOpen(false)}
                />
            ) : null}
        </Card>
    );
}
