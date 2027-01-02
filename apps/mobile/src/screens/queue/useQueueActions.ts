import { useRef, useState } from 'react';
import type { CancelReason } from '@core-domain/booking';
import { callNextOutcome, type QueueBookingByTime } from '@shared-client/queueBoard';

import { useCancelReason } from '../../components/CancelReasonSheet';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { localizedClientName } from '../../utils/clientName';
import {
    callNextInQueue,
    markQueueAttendance,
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
    return: 'queue.result.return',
} as const satisfies Record<QueueAction, MobileI18nKey>;

/** «Позвать следующего»: what it did, not what was asked for. */
const CALL_NEXT_KEYS = {
    called: 'queue.result.call',
    finishedAndCalled: 'queue.result.finishNext',
    finished: 'queue.result.nextGone',
    behind: 'queue.result.behind',
} as const satisfies Record<ReturnType<typeof callNextOutcome>, MobileI18nKey>;

/** What a command of a master led to: the booking the visit goes on over (§4.3), or an end after the working day. */
export type QueueNotice = { conflict?: QueueConflict | null; overHours?: boolean };

/** The name of a ticket's client as the salon calls them; a ticket without data is «Клиент в зале». */
export function useEntryName() {
    const { t } = useLanguage();
    return (entry: Pick<QueueEntry, 'client_name'>) => localizedClientName(entry.client_name, t) ?? t('queue.walkInClient');
}

/**
 * The commands of the board: one at a time (`pending` is the ticket, «next:<staff>» or «<booking>:came|absent»), «Не подошёл» and «Не
 * пришёл» confirmed and «Убрать» asked why first (the board renders `sheet`), the result as a toast. What it led to stays in the card of
 * the master until the next command; then `onChanged` reads the board again right away.
 */
export function useQueueActions({ actor, onChanged }: { actor: QueueActor; onChanged: () => void }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const { confirm } = useConfirm();
    const { askReason, sheet } = useCancelReason();
    const nameOf = useEntryName();
    const [pending, setPending] = useState<string | null>(null);
    const busy = useRef(false);
    const [notices, setNotices] = useState<Record<string, QueueNotice>>({});
    const say = (staffId: string, notice: QueueNotice) => setNotices((current) => ({ ...current, [staffId]: notice }));

    const run = async <T,>(key: string, command: () => Promise<T>, onDone: (result: T) => void) => {
        if (busy.current) return false;
        busy.current = true;
        setPending(key);
        try {
            onDone(await command());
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

    const told = (staffId: string, result: QueueCommandResult, key: MobileI18nKey, type: 'success' | 'info' = 'success') => {
        say(staffId, { conflict: result.conflict, overHours: result.overHours });
        showToast(t(key), type);
    };

    const act = async (entry: QueueEntry, action: QueueAction) => {
        let reason: CancelReason | undefined;
        if (action === 'remove') {
            const given = await askReason({
                title: t('queue.confirmRemove.title'),
                message: t('queue.confirmRemove.message', { name: nameOf(entry) }),
                submitLabel: t('queue.action.remove'),
                keepLabel: t('queue.confirmRemove.keep'),
            });
            if (!given) return false;
            reason = given;
        }
        if (action === 'skip') {
            const accepted = await confirm({
                title: t('queue.confirmSkip.title'),
                message: t('queue.confirmSkip.message', { name: nameOf(entry) }),
                confirmLabel: t('queue.action.skip'),
                cancelLabel: t('queue.cancel'),
                variant: 'danger',
            });
            if (!accepted) return false;
        }
        return run(entry.id, () => runQueueAction(actor, entry.id, action, reason), (result) => told(entry.staff_id, result, RESULT_KEYS[action]));
    };

    /** The one who is next on this screen: a second tap, or the same button on another phone, calls nobody else. */
    const callNext = (staffId: string, next: { entryId: string; finishId: string | null }) =>
        run(`next:${staffId}`, () => callNextInQueue(actor, staffId, next), (result) => {
            const outcome = callNextOutcome(result, next.finishId !== null);
            told(staffId, result, CALL_NEXT_KEYS[outcome], outcome === 'finished' || outcome === 'behind' ? 'info' : 'success');
        });

    /** «Не подошёл — следующий» after the call timer: the no-show (confirmed), then the one who waits first. */
    const skipAndCallNext = async (entry: QueueEntry, next: QueueEntry | null) => {
        const skipped = await act(entry, 'skip');
        if (skipped && next) await callNext(entry.staff_id, { entryId: next.id, finishId: null });
    };

    /** Whether the client of a booking by time came. Refused, the question about the booking stays. */
    const attend = async (staffId: string, booking: QueueBookingByTime, attended: boolean) => {
        if (!attended) {
            const accepted = await confirm({
                title: t('ops.bookings.actions.noShowTitle'),
                message: t('ops.bookings.actions.noShowMessage'),
                confirmLabel: t('queue.byTime.absent'),
                cancelLabel: t('queue.cancel'),
                variant: 'danger',
            });
            if (!accepted) return;
        }
        await run(`${booking.id}:${attended ? 'came' : 'absent'}`, () => markQueueAttendance(actor, booking.id, attended), () => {
            say(staffId, {});
            showToast(t(attended ? 'queue.result.came' : 'queue.result.absent'), 'success');
        });
    };

    /** «Принять клиента» has begun a visit: what it goes over is said as after «Начать». */
    const took = (staffId: string, result: QueueCommandResult) => {
        told(staffId, result, 'queue.result.start');
        onChanged();
    };

    return { pending, notices, took, clearNotice: (staffId: string) => say(staffId, {}), act, callNext, skipAndCallNext, attend, sheet };
}
