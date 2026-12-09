import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SupplyBoard, SupplyItem } from '@shared-client/supplies';

import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../i18n';
import { errorHaptic, successHaptic } from '../../lib/haptics';
import { duplicateItem, suppliesErrorText, suppliesFailure, suppliesUnavailable } from '../../lib/supplies';
import { addSupplyItem, alsoNeedSupplyItem, editSupplyItem, suppliesKeys, type SuppliesActor } from './api';
import { supplyItemActions, type SupplyItemAction, type SupplyItemDraft } from './SupplySheets';
import { useSupplyOps } from './useSupplyOps';

/** How long «Удалено: … Отменить» stays on screen after a removal. */
export const UNDO_MS = 8_000;

/**
 * The item side of a «Закупки» board, shared by the master's and the manager's screens: the add / edit form
 * (a 409 supply_duplicate offers «Тоже нужно»; the author's own duplicate counts as added), the actions of an
 * item, status marks through the offline queue (shown at once), and «Отменить» right after a removal.
 */
export function useSupplyItemFlow({ actor, branchId, board, onRefusal }: {
    actor: SuppliesActor;
    branchId: string | null;
    board: SupplyBoard | null;
    /** A refusal that means the board on screen is stale or the feature is gone. */
    onRefusal: () => Promise<unknown>;
}) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const ops = useSupplyOps();
    const [form, setForm] = useState<{ item: SupplyItem | null } | null>(null);
    const [actionsFor, setActionsFor] = useState<SupplyItem | null>(null);
    const [busy, setBusy] = useState(false);
    const [lastRemoved, setLastRemoved] = useState<SupplyItem | null>(null);

    useEffect(() => {
        if (!lastRemoved) return undefined;
        const timer = setTimeout(() => setLastRemoved(null), UNDO_MS);
        return () => clearTimeout(timer);
    }, [lastRemoved]);

    const invalidate = useCallback(() => queryClient.invalidateQueries({ queryKey: suppliesKeys.actor(actor) }), [queryClient, actor]);

    /** The board's items with the marks still in the queue applied, so a mark shows at once, offline too. */
    const items = useMemo(() => (board?.items ?? []).map((item) => {
        const status = ops.queued.get(item.id);
        return status && status !== item.status ? { ...item, status } : item;
    }), [board, ops.queued]);

    const refuse = async (error: unknown) => {
        errorHaptic();
        if (!suppliesUnavailable(error)) showToast(suppliesErrorText(suppliesFailure(error), t), 'error');
        await onRefusal();
    };

    const alsoNeed = async (item: SupplyItem, urgency?: SupplyItem['urgency']) => {
        setBusy(true);
        try {
            await alsoNeedSupplyItem(actor, item.id, urgency && urgency !== 'none' ? urgency : undefined);
            successHaptic();
            showToast(t('supplies.alsoDone', { name: item.name }), 'success');
            await invalidate();
        } catch (error) {
            await refuse(error);
        } finally {
            setBusy(false);
        }
    };

    const submitForm = async (draft: SupplyItemDraft) => {
        if (!branchId || !form) return;
        const editing = form.item;
        setBusy(true);
        try {
            if (editing) {
                await editSupplyItem(actor, editing.id, { name: draft.name, qty: draft.qty || null, note: draft.note || null, urgency: draft.urgency });
                showToast(t('supplies.saved'), 'success');
            } else {
                await addSupplyItem(actor, { branchId, name: draft.name, qty: draft.qty || null, note: draft.note || null, urgency: draft.urgency });
                showToast(t('supplies.added', { name: draft.name }), 'success');
            }
            successHaptic();
            setForm(null);
            await invalidate();
        } catch (error) {
            const failure = suppliesFailure(error);
            const duplicate = editing ? null : duplicateItem(failure);
            if (!duplicate) {
                setBusy(false);
                await refuse(error);
                return;
            }
            setForm(null);
            setBusy(false);
            // A retried add of one's own item comes back as a duplicate: it is in the list (ARCH_REVIEW nits).
            if (duplicate.isOwn) {
                showToast(t('supplies.alreadyListed', { name: duplicate.name }), 'info');
                await invalidate();
                return;
            }
            const accepted = await confirm({
                title: t('supplies.duplicateTitle', { name: duplicate.name }),
                message: t('supplies.duplicateBody'),
                confirmLabel: t('supplies.actions.also'),
                cancelLabel: t('cabinet.ui.cancel'),
            });
            if (accepted) await alsoNeed(duplicate, draft.urgency);
            else await invalidate();
        } finally {
            setBusy(false);
        }
    };

    const runAction = (item: SupplyItem, action: SupplyItemAction) => {
        setActionsFor(null);
        if (!branchId) return;
        switch (action) {
            case 'edit':
                setForm({ item });
                return;
            case 'also':
                void alsoNeed(item);
                return;
            case 'bought':
                ops.mark(actor, branchId, item, 'bought');
                return;
            case 'not_found':
                ops.mark(actor, branchId, item, 'not_found');
                return;
            case 'unmark':
            case 'restore':
                ops.mark(actor, branchId, item, 'pending');
                if (lastRemoved?.id === item.id) setLastRemoved(null);
                return;
            case 'remove':
                ops.mark(actor, branchId, item, 'removed');
                setLastRemoved(item);
                return;
        }
    };

    const viewer = { canManage: !!board?.canManage, canAdd: !!board?.canAdd };
    const actionsOf = (item: SupplyItem) => supplyItemActions(item, viewer);

    return {
        items,
        ops,
        busy,
        form,
        openAdd: () => setForm({ item: null }),
        closeForm: () => setForm(null),
        submitForm: (draft: SupplyItemDraft) => void submitForm(draft),
        actionsFor,
        openActions: setActionsFor,
        closeActions: () => setActionsFor(null),
        actionsOf,
        runAction,
        lastRemoved,
        undoRemove: () => {
            if (lastRemoved) runAction(lastRemoved, 'restore');
        },
    };
}
