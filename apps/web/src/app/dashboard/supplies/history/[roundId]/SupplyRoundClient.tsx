'use client';

import type { SupplyItem, SupplyRoundDetail } from '@shared-client/supplies';
import { useEffect, useState } from 'react';

import { useLanguage } from '@/app/_components/i18n/LanguageProvider';
import { SupplyItemRow, SupplyList, SupplySection } from '@/app/_components/supplies/SupplyParts';
import { useBusinessTimeZone } from '@/components/BusinessTimeZoneContext';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from '@/components/ui/IntentLink';
import { Skeleton } from '@/components/ui/Skeleton';
import { fetchSupplyRound } from '@/lib/supplies/suppliesClient';
import {
    fill,
    historyRoundLines,
    sortSupplyItems,
    suppliesDayLabel,
    suppliesHidden,
    type SuppliesLocale,
    type SuppliesT,
} from '@/lib/supplies/suppliesView';

const GROUPS: { status: SupplyItem['status']; key: string }[] = [
    { status: 'bought', key: 'manageSupplies.group.bought' },
    { status: 'carried', key: 'manageSupplies.group.carried' },
    { status: 'not_found', key: 'manageSupplies.group.notFound' },
    { status: 'pending', key: 'manageSupplies.group.pending' },
    { status: 'removed', key: 'manageSupplies.group.removed' },
];

/** One finished purchase: its date, amount and note, and what was bought, moved on and removed. */
export default function SupplyRoundClient({ roundId }: { roundId: string }) {
    const { t: translate, locale } = useLanguage();
    const t = translate as SuppliesT;
    const lang = locale as SuppliesLocale;
    const timeZone = useBusinessTimeZone();
    const [detail, setDetail] = useState<SupplyRoundDetail | null>(null);
    const [state, setState] = useState<'loading' | 'hidden' | 'error'>('loading');

    useEffect(() => {
        let active = true;
        void fetchSupplyRound(roundId).then((result) => {
            if (!active) return;
            if (result.ok) setDetail(result.data);
            else setState(suppliesHidden(result) ? 'hidden' : 'error');
        });
        return () => { active = false; };
    }, [roundId]);

    if (state === 'hidden') return <EmptyState title={t('supplies.unavailableTitle')} description={t('supplies.unavailableMessage')} />;
    if (!detail) {
        return state === 'error'
            ? <AlertBanner variant="danger" message={t('manageSupplies.roundError')} />
            : <Skeleton className="h-48 w-full" />;
    }
    const { round, items } = detail;
    const lines = historyRoundLines(round, t, lang, timeZone);
    const sorted = sortSupplyItems(items, 'shopping');
    return (
        <div className="space-y-6">
            <div className="space-y-2">
                <Link href={`/dashboard/supplies/history?branchId=${round.branchId}`} className="text-sm font-semibold text-[var(--accent-text)]">
                    ← {t('manageSupplies.history')}
                </Link>
                <h1 className="text-2xl font-semibold text-[var(--text-primary)]">{lines.title}</h1>
                <p className="text-sm text-[var(--text-secondary)]">{lines.subtitle}</p>
                {round.plannedDate && <p className="text-sm text-[var(--text-secondary)]">{fill(t('manageSupplies.wasPlanned'), { date: suppliesDayLabel(round.plannedDate, lang) })}</p>}
                {round.finishedByName && <p className="text-sm text-[var(--text-secondary)]">{fill(t('manageSupplies.finishedBy'), { name: round.finishedByName })}</p>}
                {round.note && <p className="text-sm text-[var(--text-secondary)] [overflow-wrap:anywhere]">{round.note}</p>}
            </div>
            {GROUPS.map((group) => {
                const list = sorted.filter((item) => item.status === group.status);
                if (!list.length) return null;
                return (
                    <SupplySection key={group.status} title={`${t(group.key)} · ${list.length}`} testId={`supplies-round-${group.status}`}>
                        <SupplyList>
                            {list.map((item) => <SupplyItemRow key={item.id} item={item} t={t} locale={lang} />)}
                        </SupplyList>
                    </SupplySection>
                );
            })}
            {!items.length && <EmptyState compact title={t('supplies.emptyTitle')} />}
        </div>
    );
}
