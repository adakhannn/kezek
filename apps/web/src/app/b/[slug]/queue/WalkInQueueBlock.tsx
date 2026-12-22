'use client';

import { useEffect, useMemo, useState } from 'react';

import { QueueJoinForm, type QueueJoinBranch, type QueueJoinService, type QueueJoinStaff } from './QueueJoinForm';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { Card } from '@/components/ui/Card';
import Link from '@/components/ui/IntentLink';
import { buttonStyles } from '@/components/ui/buttonStyles';
import { parseQueueAvailability, queueBranches, type QueueAvailability } from '@/lib/walkInQueue/clientQueueModel';

/** The link back from sign-in opens the form at once. */
export const QUEUE_OPEN_PARAM = 'queue';

/**
 * «Живая очередь» on the salon page and the booking page (docs/WALK_IN_QUEUE.md §11). Shown only when the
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
    const [availability, setAvailability] = useState<QueueAvailability | null>(null);
    // Back from sign-in (?queue=1) the form is open at once. Safe for hydration: nothing renders before availability.
    const [open, setOpen] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get(QUEUE_OPEN_PARAM) === '1');

    useEffect(() => {
        let alive = true;
        // Never breaks the salon page: any failure just leaves the block hidden.
        Promise.resolve()
            .then(() => fetch(`/api/queue/availability?biz_id=${encodeURIComponent(bizId)}`, { cache: 'no-store' }))
            .then(async (response) => (response?.ok ? response.json() : null))
            .then((payload: { ok?: boolean; data?: unknown } | null) => {
                if (alive && payload?.ok) setAvailability(parseQueueAvailability(payload.data));
            })
            .catch(() => undefined);
        return () => { alive = false; };
    }, [bizId]);

    const openBranches = useMemo(() => {
        const offered = new Map(queueBranches(availability).map((branch) => [branch.branch_id, branch]));
        return branches
            .filter((branch) => offered.has(branch.id))
            .map((branch) => ({ ...branch, needs_location: offered.get(branch.id)?.needs_location === true }));
    }, [availability, branches]);

    if (openBranches.length === 0) return null;

    const signInHref = `/auth/sign-in?redirect=${encodeURIComponent(`/b/${slug}?${QUEUE_OPEN_PARAM}=1`)}`;

    return (
        <Card tone="client" variant="elevated" padding="lg" id="queue" data-testid="walk-in-queue-block">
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
