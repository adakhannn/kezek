import { useRef, useState } from 'react';

import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../i18n';
import { localizedClientName } from '../../utils/clientName';
import { formatTime } from '../../utils/format';
import {
    callNextInQueue,
    queueErrorMessage,
    runQueueAction,
    type QueueAction,
    type QueueActor,
    type QueueCommandResult,
    type QueueConflict,
    type QueueEntry,
} from './queueApi';

const RESULT_KEYS = {
    call: 'queue.result.call',
    start: 'queue.result.start',
    done: 'queue.result.done',
    skip: 'queue.result.skip',
    remove: 'queue.result.remove',
} as const;

/** The name of a ticket's client as the salon calls them; a ticket without data is «Клиент в зале». */
export function useEntryName() {
    const { t } = useLanguage();
    return (entry: Pick<QueueEntry, 'client_name'>) => localizedClientName(entry.client_name, t) ?? t('queue.walkInClient');
}

/**
 * The commands of the board: one at a time per ticket (the key is the ticket or «next:<staff>»), «Не подошёл»
 * and «Убрать» confirmed first, the result as a toast, the booking in the way (§4.3) kept under the master
 * until the next command, then `onChanged` reads the board again right away.
 */
export function useQueueActions({ actor, timezone, onChanged }: { actor: QueueActor; timezone?: string | null; onChanged: () => void }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const { confirm } = useConfirm();
    const nameOf = useEntryName();
    const [pending, setPending] = useState<string | null>(null);
    const busy = useRef(false);
    const [conflicts, setConflicts] = useState<Record<string, string>>({});

    const conflictText = (conflict: QueueConflict) => t('queue.conflict', {
        client: conflict.client_name?.trim() || t('queue.conflictClient'),
        time: formatTime(conflict.start_at, timezone),
    });

    const finish = (staffId: string, action: QueueAction, result: QueueCommandResult) => {
        setConflicts((current) => {
            const next = { ...current };
            if (result.conflict) next[staffId] = conflictText(result.conflict);
            else delete next[staffId];
            return next;
        });
        if (result.conflict) showToast(conflictText(result.conflict), 'warning');
        else showToast(t(action === 'done' && result.released ? 'queue.result.released' : RESULT_KEYS[action]), 'success');
    };

    const run = async (key: string, staffId: string, action: QueueAction, command: () => Promise<QueueCommandResult>) => {
        if (busy.current) return false;
        busy.current = true;
        setPending(key);
        try {
            finish(staffId, action, await command());
            return true;
        } catch (error) {
            showToast(queueErrorMessage(error, t('queue.actionError'), t), 'error');
            return false;
        } finally {
            busy.current = false;
            setPending(null);
            onChanged();
        }
    };

    const act = async (entry: QueueEntry, action: QueueAction) => {
        if (action === 'skip' || action === 'remove') {
            const accepted = await confirm({
                title: t(action === 'skip' ? 'queue.confirmSkip.title' : 'queue.confirmRemove.title'),
                message: t(action === 'skip' ? 'queue.confirmSkip.message' : 'queue.confirmRemove.message', { name: nameOf(entry) }),
                confirmLabel: t(action === 'skip' ? 'queue.action.skip' : 'queue.action.remove'),
                cancelLabel: t('queue.cancel'),
                variant: 'danger',
            });
            if (!accepted) return false;
        }
        return run(entry.id, entry.staff_id, action, () => runQueueAction(actor, entry.id, action));
    };

    const callNext = (staffId: string) => run(`next:${staffId}`, staffId, 'call', () => callNextInQueue(actor, staffId));

    /** «Не подошёл — следующий» after the call timer: the no-show (confirmed), then the next ticket. */
    const skipAndCallNext = async (entry: QueueEntry, hasNext: boolean) => {
        const skipped = await act(entry, 'skip');
        if (skipped && hasNext) await callNext(entry.staff_id);
    };

    return { pending, conflicts, act, callNext, skipAndCallNext };
}
