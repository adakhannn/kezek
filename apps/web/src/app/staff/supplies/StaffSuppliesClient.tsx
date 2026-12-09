'use client';

import { useMemo } from 'react';

import { useSelectedStaffId } from '../staffSelectionContext';

import {
    BranchSelect,
    SUPPLY_CARD,
    SupplyDuplicateDialog,
    SupplyFeedback,
    SupplyItemDialog,
    SupplyItemRow,
    SupplyList,
    SupplySection,
} from '@/app/_components/supplies/SupplyParts';
import { useSuppliesBoard } from '@/app/_components/supplies/useSuppliesBoard';
import { AlertBanner } from '@/components/ui/AlertBanner';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import type { SuppliesActor } from '@/lib/supplies/suppliesClient';
import { plannedTitle, plural } from '@/lib/supplies/suppliesView';

/**
 * «Закупки» of the master (/staff/supplies; supplies SPEC §2, §7, the app's StaffSuppliesScreen): the branch's
 * list for the next purchase, adding an item (with names bought before; «Тоже нужно» when it is already
 * listed), editing, removing and restoring one's own pending items. Read-only when the business turned adding
 * off; «Идёт закупка» while the manager shops. A branch picker only for a master of several branches.
 */
export default function StaffSuppliesClient() {
    const staffId = useSelectedStaffId();
    const actor = useMemo<SuppliesActor>(() => ({ kind: 'staff', staffId }), [staffId]);
    const board = useSuppliesBoard(actor);
    const { t, lang, data, loadState, items, inactive, busy } = board;

    if (loadState === 'hidden') return <EmptyState title={t('supplies.unavailableTitle')} description={t('supplies.unavailableMessage')} />;
    if (loadState === 'forbidden') return <EmptyState title={t('supplies.forbiddenTitle')} description={t('supplies.forbiddenMessage')} />;
    if (!data) {
        return loadState === 'error' ? (
            <AlertBanner variant="danger" message={t('supplies.loadError')}
                action={<Button type="button" size="sm" variant="secondary" onClick={() => void board.load()}>{t('manageDaysOff.retry')}</Button>} />
        ) : (
            <div className="space-y-3" aria-busy="true">
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-64 w-full" />
            </div>
        );
    }

    const { round, canAdd } = data.board;
    const shopping = round.status === 'shopping';
    const listed = items.filter((item) => item.status !== 'removed' && item.status !== 'carried');
    const removedOwn = items.filter((item) => item.status === 'removed' && item.isOwn);
    const pendingCount = listed.filter((item) => item.status === 'pending').length;
    const addAllowed = canAdd && !inactive;

    return (
        <div className="flex flex-col gap-6">
            <BranchSelect branches={data.branches} value={data.branchId} disabled={busy} t={t} onSelect={board.selectBranch} />

            <section className={SUPPLY_CARD} data-testid="supplies-summary">
                <h2 className="text-lg font-semibold text-[var(--text-primary)]">{plannedTitle(round.plannedDate, t, lang)}</h2>
                <p className="text-sm text-[var(--text-secondary)]">{plural(t, lang, 'supplies.items', pendingCount)}</p>
                {round.note && <p className="text-sm text-[var(--text-secondary)] [overflow-wrap:anywhere]">{round.note}</p>}
                {addAllowed && <Button type="button" onClick={board.openAdd} disabled={busy} data-testid="supplies-add">{t('supplies.add')}</Button>}
            </section>

            {shopping && <AlertBanner variant="info" title={t('supplies.shoppingTitle')} message={t('supplies.shoppingMessage')} compact />}
            {inactive && <AlertBanner variant="warning" message={t('supplies.branchInactive')} compact />}
            {!canAdd && !inactive && <AlertBanner variant="info" message={t('supplies.readOnly')} compact />}
            <SupplyFeedback board={board} />

            <SupplySection title={t('supplies.listTitle')} testId="supplies-list">
                {listed.length ? (
                    <SupplyList>
                        {listed.map((item) => (
                            <SupplyItemRow key={item.id} item={item} t={t} locale={lang} actions={board.actionsOf(item)} onAction={board.runAction} />
                        ))}
                    </SupplyList>
                ) : (
                    <EmptyState compact title={t('supplies.emptyTitle')} description={addAllowed ? t('supplies.emptyMessage') : undefined}
                        action={addAllowed ? <Button type="button" variant="outline" onClick={board.openAdd}>{t('supplies.add')}</Button> : undefined} />
                )}
            </SupplySection>

            {removedOwn.length > 0 && (
                <SupplySection title={t('supplies.removedTitle')} caption={t('supplies.removedCaption')} testId="supplies-removed">
                    <SupplyList>
                        {removedOwn.map((item) => (
                            <SupplyItemRow key={item.id} item={item} t={t} locale={lang} actions={board.actionsOf(item)} onAction={board.runAction} />
                        ))}
                    </SupplyList>
                </SupplySection>
            )}

            <SupplyItemDialog board={board} actor={actor} />
            <SupplyDuplicateDialog board={board} />
        </div>
    );
}
