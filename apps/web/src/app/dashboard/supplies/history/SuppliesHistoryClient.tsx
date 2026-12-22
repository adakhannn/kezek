'use client';

import type { SupplyHistoryRound } from '@shared-client/supplies';
import { useCallback, useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { SUPPLY_CARD } from '@/app/_components/supplies/SupplyParts';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { Skeleton } from '@/components/ui/Skeleton';
import { fetchSupplyHistory } from '@/lib/supplies/suppliesClient';
import { historyRoundLines, suppliesHidden, type SuppliesLocale, type SuppliesT } from '@/lib/supplies/suppliesView';

/** Finished purchases of one branch, newest first, page by page (`before` = finishedAt of the oldest shown). */
export default function SuppliesHistoryClient({ branchId }: { branchId: string }) {
    const { t: translate, locale } = useLanguage();
    const t = translate as SuppliesT;
    const lang = locale as SuppliesLocale;
    const timeZone = useBusinessTimeZone();
    const [rounds, setRounds] = useState<SupplyHistoryRound[] | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [state, setState] = useState<'ready' | 'hidden' | 'error'>('ready');
    const [loading, setLoading] = useState(false);

    const loadPage = useCallback(async (before: string | null) => {
        setLoading(true);
        const result = await fetchSupplyHistory(branchId, before);
        setLoading(false);
        if (!result.ok) {
            setState(suppliesHidden(result) ? 'hidden' : 'error');
            return;
        }
        setState('ready');
        setRounds((current) => (before && current ? [...current, ...result.data.rounds] : result.data.rounds));
        setHasMore(result.data.hasMore);
    }, [branchId]);

    useEffect(() => {
        let active = true;
        void fetchSupplyHistory(branchId, null).then((result) => {
            if (!active) return;
            if (!result.ok) {
                setState(suppliesHidden(result) ? 'hidden' : 'error');
                return;
            }
            setRounds(result.data.rounds);
            setHasMore(result.data.hasMore);
        });
        return () => { active = false; };
    }, [branchId]);

    if (state === 'hidden') return <EmptyState title={t('supplies.unavailableTitle')} description={t('supplies.unavailableMessage')} />;
    if (state === 'error' && !rounds) {
        return <AlertBanner variant="danger" message={t('manageSupplies.historyError')}
            action={<Button type="button" size="sm" variant="secondary" onClick={() => void loadPage(null)}>{t('manageDaysOff.retry')}</Button>} />;
    }
    if (!rounds) return <Skeleton className="h-48 w-full" />;
    if (!rounds.length) {
        return <EmptyState title={t('manageSupplies.historyEmptyTitle')} description={t('manageSupplies.historyEmptyMessage')}
            action={<Link href={`/dashboard/supplies?branchId=${branchId}`} className="font-semibold text-[var(--accent-text)]">{t('manageSupplies.backToList')}</Link>} />;
    }
    const oldest = rounds[rounds.length - 1];
    return (
        <div className="space-y-4">
            <ul className={`${SUPPLY_CARD} divide-y divide-[var(--border-subtle)] !space-y-0 !p-0`} data-testid="supplies-history-list">
                {rounds.map((round) => {
                    const lines = historyRoundLines(round, t, lang, timeZone);
                    return (
                        <li key={round.id}>
                            <Link href={`/dashboard/supplies/history/${round.id}`} className="block space-y-1 px-4 py-3 hover:bg-[var(--surface-raised)] sm:px-5"
                                data-testid={`supplies-history-${round.id}`}>
                                <span className="block font-semibold text-[var(--text-primary)]">{lines.title}</span>
                                <span className="block text-sm text-[var(--text-secondary)]">{lines.subtitle}</span>
                            </Link>
                        </li>
                    );
                })}
            </ul>
            {state === 'error' && <AlertBanner variant="warning" message={t('manageSupplies.historyError')} compact />}
            {hasMore && oldest?.finishedAt && (
                <Button type="button" variant="outline" fullWidth isLoading={loading} disabled={loading}
                    onClick={() => void loadPage(oldest.finishedAt)} data-testid="supplies-history-more">
                    {t('manageSupplies.historyMore')}
                </Button>
            )}
        </div>
    );
}
