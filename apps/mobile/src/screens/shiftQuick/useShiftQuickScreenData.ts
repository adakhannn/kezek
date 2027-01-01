import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    calculateBaseShares,
    calculateDisplayShares,
    calculateTopupAmount,
    calculateTotalConsumables,
    calculateTotalDiscount,
    calculateTotalServiceAmount,
    calculateTotalTips,
    knownSharePercents,
} from '@core-domain/finance';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../hooks/useAuth';
import { useScreenFocused } from '../../hooks/useScreenFocused';
import { useCurrentStaff } from '../../hooks/useCurrentStaff';
import { useLanguage } from '../../i18n';
import { apiRequest } from '../../lib/api';
import { setLineCertificate } from '../../lib/lineCertificate';
import { getApiErrorCode, getErrorMessage } from '../../lib/errors';
import { readShiftPosition, shiftLocationMessage } from '../../lib/shiftPosition';
import type { ShiftPosition } from '../../lib/shiftPosition';
import { isBookingRowLockedError } from '../../lib/shiftLine';
import { STAFF_ID_HEADER } from '../../lib/staffSelectionStorage';
import { getOfflineQueue, getShiftCache, ownsOperation, saveOfflineQueue, saveShiftCache } from './offlineStorage';
import type { ShiftOfflineOperation, ShiftOwner } from './offlineStorage';
import { applySavedLedger, captureShiftLedger, closeShiftLedger, editShiftLedger, errorStatus, isShiftLedgerSnapshot, readSavedLedger, removeShiftItem, serializeShiftItems, ShiftCommandInReviewError, UnconfirmedShiftCommandError } from './commandProtocol';
import type { FinanceData, ShiftItemEdit, ShiftLedgerSnapshot, ShiftQuickMetrics } from './types';

/** Commands replayed from the queue: all save the ledger with its revision, or close it. */
const LEDGER_COMMANDS: readonly ShiftOfflineOperation['type'][] = ['addItem', 'updateItem', 'deleteItem', 'close'];

type StaffInfo = { id: string; full_name: string; biz_id?: string; business?: { tz?: string | null } | null };
type MutationResult = { queued: boolean };

export function useShiftQuickScreenData() {
    const { user } = useAuth();
    const { showToast } = useToast();
    const { t } = useLanguage();
    const focused = useScreenFocused();
    const reviewMessage = t('staff.shiftQuick.reviewMessage');
    // The owner switched «Финансы» off meanwhile: the rows stay on the phone, and the master reads why.
    const reviewReason = useCallback((error: unknown) => isBookingRowLockedError(error) ? t('finance.bookingRowLocked')
        : getApiErrorCode(error) === 'section_off' ? t('sections.financeOff.unsaved') : reviewMessage, [reviewMessage, t]);
    const queryClient = useQueryClient();
    const [refreshing, setRefreshing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [queue, setQueue] = useState<ShiftOfflineOperation[]>([]);
    const [queueError, setQueueError] = useState<string | null>(null);
    // Replay and interactive commands share a lock, including synchronous double taps.
    const lock = useRef(false);
    // This phone's confirmed saves since the screen opened (followOwnSaves).
    const ownSaves = useRef(new Map<number, ShiftLedgerSnapshot>());
    // Every /api/staff/* request names the staff card it acts as (ARCH-02).
    const currentStaff = useCurrentStaff();
    const staffInfo: StaffInfo | null = currentStaff.staffInfo;
    // The queue and cache are kept per person, business and staff card (audit M6).
    const bizId = staffInfo?.biz_id || undefined;
    const owner = useMemo<ShiftOwner | null>(() => user?.id && staffInfo?.id
        ? { userId: user.id, staffId: staffInfo.id, ...(bizId ? { bizId } : {}) } : null, [user?.id, staffInfo?.id, bizId]);
    const ownerRef = useRef(owner);
    ownerRef.current = owner;
    const queryKey = useMemo(() => ['staff-finance', user?.id, staffInfo?.id], [user?.id, staffInfo?.id]);
    const assertOwner = useCallback(() => {
        if (!owner || ownerRef.current !== owner) throw new Error(t('staff.shiftQuick.accountChanged'));
        return owner;
    }, [owner, t]);
    const loadFinance = useCallback(async (allowCache: boolean): Promise<FinanceData> => {
        const currentOwner = assertOwner();
        try {
            const response = await apiRequest<{ ok: boolean; data: FinanceData }>('/api/staff/finance', {
                headers: { [STAFF_ID_HEADER]: currentOwner.staffId },
            });
            if (!response.ok || !response.data?.today) throw new Error(t('staff.shiftQuick.loadShiftError'));
            assertOwner();
            await saveShiftCache(response.data, currentOwner);
            return response.data;
        } catch (error) {
            if (allowCache && errorStatus(error) === undefined) {
                const cached = await getShiftCache(currentOwner);
                assertOwner();
                if (cached) return cached;
            }
            throw error;
        }
    }, [assertOwner, t]);
    const financeQuery = useQuery({
        queryKey, queryFn: () => loadFinance(true), enabled: !!owner, retry: 1,
        // Every save puts the confirmed rows here itself; returning to the screen need not load the day again at once.
        staleTime: 30_000,
        // The saved copy of the day counts as just read; the connection coming back replaces it.
        refetchOnReconnect: 'always',
    });
    const readQueue = useCallback(async (queueOwner: ShiftOwner) => {
        try {
            const value = await getOfflineQueue(queueOwner);
            setQueue(value);
            setQueueError(null);
            return value;
        } catch (error) {
            setQueueError(t('staff.shiftQuick.queueUnreadable'));
            throw error;
        }
    }, [t]);
    const persistQueue = useCallback(async (queueOwner: ShiftOwner, value: ShiftOfflineOperation[]) => {
        await saveOfflineQueue(queueOwner, value);
        setQueue(value);
        setQueueError(null);
    }, []);
    const runLocked = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
        if (lock.current) throw new Error(t('staff.shiftQuick.waitCurrent'));
        lock.current = true;
        setBusy(true);
        try { return await work(); }
        finally { lock.current = false; setBusy(false); }
    }, [t]);
    const acceptSave = useCallback(async (response: unknown, payload: ShiftLedgerSnapshot) => {
        const saved = readSavedLedger(response, payload, t);
        const currentOwner = assertOwner();
        ownSaves.current.set(payload.expectedRevision, { expectedShiftId: saved.shiftId, expectedRevision: saved.revision, items: serializeShiftItems(saved.items) });
        await queryClient.cancelQueries({ queryKey });
        const current = queryClient.getQueryData<FinanceData>(queryKey);
        if (current?.today.shift?.id === saved.shiftId && current.today.shift.ledger_revision <= saved.revision) {
            const next = applySavedLedger(current, saved, t);
            queryClient.setQueryData(queryKey, next);
            await saveShiftCache(next, currentOwner);
        }
    }, [assertOwner, queryClient, queryKey, t]);
    const sendOperation = useCallback(async (operation: ShiftOfflineOperation) => {
        const currentOwner = assertOwner();
        const operationOwner = operation.owner;
        if (!operationOwner || !ownsOperation(operation, currentOwner) || !isShiftLedgerSnapshot(operation.data)
            || !LEDGER_COMMANDS.includes(operation.type)) {
            throw new Error(t('staff.shiftQuick.manualReview'));
        }
        await queryClient.cancelQueries({ queryKey });
        assertOwner();
        // A command acts as the card that created it, never as a card chosen later.
        const response = await apiRequest<unknown>(operation.type === 'close'
            ? '/api/staff/shift/close' : '/api/staff/shift/items', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', [STAFF_ID_HEADER]: operationOwner.staffId },
            body: JSON.stringify(operation.data),
        });
        if (operation.type === 'close') {
            const result = response as { ok?: boolean; data?: { shift?: FinanceData['today']['shift'] } };
            const shift = result?.data?.shift;
            if (!result?.ok || !shift || shift.id !== operation.data.expectedShiftId || shift.status !== 'closed'
                || !Number.isSafeInteger(shift.ledger_revision) || shift.ledger_revision <= operation.data.expectedRevision) {
                throw new UnconfirmedShiftCommandError(reviewMessage);
            }
            assertOwner();
            await queryClient.cancelQueries({ queryKey });
            const current = queryClient.getQueryData<FinanceData>(queryKey);
            if (current?.today.shift?.id === shift.id && current.today.shift.ledger_revision <= shift.ledger_revision) {
                const next: FinanceData = { ...current, today: { ...current.today, shift, status: 'closed' } };
                queryClient.setQueryData(queryKey, next);
                await saveShiftCache(next, currentOwner);
            }
        } else {
            await acceptSave(response, operation.data);
        }
    }, [acceptSave, assertOwner, queryClient, queryKey, reviewMessage, t]);
    const processOfflineQueue = useCallback(async () => {
        if (!owner || !financeQuery.data || lock.current) return;
        try {
            if (!(await readQueue(owner)).length || lock.current) return;
            await runLocked(async () => {
                let pending = await readQueue(owner);
                while (pending.length) {
                    const operation = pending[0];
                    assertOwner();
                    if (operation.state === 'review') break;
                    if (!ownsOperation(operation, owner) || !isShiftLedgerSnapshot(operation.data)
                        || !LEDGER_COMMANDS.includes(operation.type)) {
                        await persistQueue(owner, [{ ...operation, state: 'review', reason: t('staff.shiftQuick.foreignOperation') }, ...pending.slice(1)]);
                        break;
                    }
                    try {
                        await sendOperation(operation);
                    } catch (error) {
                        // Never replace the original revision. A lost success response
                        // becomes a conflict on exact replay and requires explicit review.
                        const status = errorStatus(error);
                        assertOwner();
                        if ((status !== undefined && status < 500) || error instanceof UnconfirmedShiftCommandError) {
                            await persistQueue(owner, [{ ...operation, state: 'review', reason: reviewReason(error) }, ...pending.slice(1)]);
                        }
                        break;
                    }
                    pending = pending.slice(1);
                    await persistQueue(owner, pending);
                }
            });
        } catch {
            // Storage failure is visible and blocks writes; leave persisted data intact.
        }
    }, [owner, financeQuery.data, runLocked, readQueue, assertOwner, persistQueue, sendOperation, reviewReason, t]);
    // Another person or card: their queue is never shown here; this owner's is read afresh.
    useEffect(() => {
        let cancelled = false;
        setQueue([]);
        setQueueError(null);
        if (owner) {
            getOfflineQueue(owner).then((value) => { if (!cancelled) setQueue(value); },
                () => { if (!cancelled) setQueueError(t('staff.shiftQuick.queueUnreadable')); });
        }
        return () => { cancelled = true; };
    }, [owner, t]);
    // The queue is retried every 30 s only while the shift screen is the visible one (audit M18); coming back to it retries at once.
    useEffect(() => {
        if (!focused) return undefined;
        void processOfflineQueue();
        const interval = setInterval(() => void processOfflineQueue(), 30000);
        return () => clearInterval(interval);
    }, [processOfflineQueue, focused]);

    const executeCommand = async (type: 'close' | 'addItem' | 'updateItem' | 'deleteItem', payload: ShiftLedgerSnapshot,
        edit?: ShiftItemEdit): Promise<MutationResult> => runLocked(async () => {
        const currentOwner = assertOwner();
        const pending = await readQueue(currentOwner);
        const replacing = edit?.replacesQueuedAt;
        if (pending.length && !(pending.length === 1 && pending[0].timestamp === replacing
            && pending[0].state === 'review' && ownsOperation(pending[0], currentOwner))) {
            throw new Error(t('staff.shiftQuick.checkDraftFirst'));
        }
        const operation: ShiftOfflineOperation = { type, data: payload, owner: currentOwner,
            state: 'pending', timestamp: new Date().toISOString(),
            ...(edit ? { edit: { item: edit.item, itemId: edit.itemId } } : {}),
        };
        try {
            await sendOperation(operation);
        } catch (error) {
            assertOwner();
            const status = errorStatus(error);
            if (status !== undefined && status >= 400 && status < 500 && status !== 409) throw error;
            // A saved booking row cannot be removed or relinked: nothing was written and a review would
            // not help, so the person reads why instead of a queued conflict.
            if (isBookingRowLockedError(error)) throw new Error(t('finance.bookingRowLocked'));
            const review = status === 409 || error instanceof UnconfirmedShiftCommandError;
            await persistQueue(currentOwner, [{ ...operation, state: review ? 'review' : 'pending', reason: review ? reviewReason(error) : undefined }]);
            if (review) throw new ShiftCommandInReviewError(reviewReason(error));
            return { queued: true };
        }
        if (replacing) await persistQueue(currentOwner, []);
        return { queued: false };
    });
    const openShiftMutation = useMutation({
        mutationFn: () => runLocked(async () => {
            const currentOwner = assertOwner();
            if ((await readQueue(currentOwner)).length) throw new Error(t('staff.shiftQuick.checkQueueFirst'));
            await queryClient.cancelQueries({ queryKey });
            // Opening has no revision precondition; never automatically replay an unknown outcome.
            const open = (position?: ShiftPosition) => apiRequest<{ ok: boolean }>('/api/staff/shift/open', {
                method: 'POST',
                headers: { [STAFF_ID_HEADER]: currentOwner.staffId },
                ...(position ? { body: JSON.stringify(position) } : {}),
            });
            // A fresh position takes up to 15 s, and only a business that opens shifts near the branch needs it.
            // Such a business refuses the first request before anything is written, then the position goes along.
            let response: { ok: boolean };
            try {
                response = await open();
            } catch (error) {
                if (getApiErrorCode(error) !== 'location_required') throw error;
                const position = await readShiftPosition();
                if (!position) throw error;
                response = await open(position);
            }
            if (!response.ok) throw new Error(t('staff.shiftQuick.openError'));
            const data = await loadFinance(false);
            queryClient.setQueryData(queryKey, data);
        }),
        onSuccess: () => showToast(t('staff.shiftQuick.opened'), 'success'),
        onError: (error) => showToast(shiftLocationMessage(error, t) ?? getErrorMessage(error, t('staff.shiftQuick.openError'), t), 'error'),
    });
    const closeShiftMutation = useMutation({
        mutationFn: (base: ShiftLedgerSnapshot) => executeCommand('close', closeShiftLedger(base, t)),
        onSuccess: (result) => showToast(t(result.queued ? 'staff.shiftQuick.closeQueued' : 'staff.shiftQuick.closed'), result.queued ? 'warning' : 'success'),
        onError: (error) => showToast(getErrorMessage(error, t('staff.shiftQuick.closeError'), t), 'error'),
    });
    const addClientMutation = useMutation({ mutationFn: (edit: ShiftItemEdit) => executeCommand('addItem', editShiftLedger(edit, t), edit) });
    const updateClientMutation = useMutation({ mutationFn: (edit: ShiftItemEdit) => executeCommand('updateItem', editShiftLedger(edit, t), edit) });
    // S4: no draft is kept for a removal (nothing to edit), so a removal under review can only be discarded.
    const deleteClientMutation = useMutation({ mutationFn: ({ base, itemId }: { base: ShiftLedgerSnapshot; itemId: string }) =>
        executeCommand('deleteItem', removeShiftItem(base, itemId, t)) });

    /**
     * A gift certificate on a saved line, or off it (docs/GIFT_CERTIFICATES.md). Only with a connection: the database takes the sum at once,
     * and a sum taken later from a queue could already be spent elsewhere. The rows and sums then come back from the server.
     */
    const setCertificate = (itemId: string, code: string | null) => runLocked(async () => {
        const currentOwner = assertOwner();
        if ((await readQueue(currentOwner)).length) throw new Error(t('staff.shiftQuick.checkQueueFirst'));
        const base = captureShiftLedger(queryClient.getQueryData<FinanceData>(queryKey), t);
        await queryClient.cancelQueries({ queryKey });
        try {
            const saved = await setLineCertificate({ itemId, code, expectedRevision: base.expectedRevision },
                (path, init) => apiRequest(path, { ...init, headers: { ...init.headers, [STAFF_ID_HEADER]: currentOwner.staffId } }));
            // A client typed meanwhile is saved on the new revision, as after this phone's own saves.
            ownSaves.current.set(base.expectedRevision, { ...base, expectedRevision: saved.revision });
            return saved;
        } finally {
            await loadFinance(false).then((fresh) => queryClient.setQueryData(queryKey, fresh), () => queryClient.invalidateQueries({ queryKey }));
        }
    });
    // Explicit review bypasses the offline cache. Refresh alone never rebases a draft.
    const reloadForReview = () => runLocked(async () => {
        await queryClient.cancelQueries({ queryKey });
        const fresh = await loadFinance(false);
        queryClient.setQueryData(queryKey, fresh);
        return fresh;
    });
    // «Сбросить» touches only this person's queue of this card (audit M6).
    const discardReviewedQueue = () => runLocked(async () => {
        const currentOwner = assertOwner();
        const pending = await readQueue(currentOwner);
        assertOwner();
        if (pending[0]?.state !== 'review') throw new Error(t('staff.shiftQuick.waitQueue'));
        await persistQueue(currentOwner, pending.slice(1));
    });
    const onRefresh = async () => {
        setRefreshing(true);
        try {
            await processOfflineQueue();
            if (!lock.current) await reloadForReview();
        } catch (error) { showToast(getErrorMessage(error, t('staff.shiftQuick.refreshError'), t), 'error'); }
        finally { setRefreshing(false); }
    };
    const metrics = useMemo<ShiftQuickMetrics>(() => computeShiftQuickMetrics(financeQuery.data), [financeQuery.data]);
    const reviewOperation = queue.find(item => item.state === 'review');
    const reviewItems = owner && reviewOperation && ownsOperation(reviewOperation, owner)
        && isShiftLedgerSnapshot(reviewOperation.data) ? reviewOperation.data.items : undefined;
    return { staffInfo, staffLoading: currentStaff.isLoading, needsSelection: currentStaff.needsSelection,
        financeData: financeQuery.data, isLoading: financeQuery.isLoading, error: financeQuery.error,
        refreshing, isProcessingQueue: busy, pendingQueueCount: queue.length, reviewOperation, reviewItems,
        queueError, canRestoreDraft: queue.length === 1 && !!owner && !!reviewOperation?.edit
            && ownsOperation(reviewOperation, owner) && isShiftLedgerSnapshot(reviewOperation.data),
        reloadForReview, discardReviewedQueue, ownSaves, setCertificate, metrics, openShiftMutation, closeShiftMutation,
        addClientMutation, updateClientMutation, deleteClientMutation, onRefresh };
}

/**
 * The live split of an open shift, from the shared finance domain the website and the close command
 * use (@core-domain/finance): base shares by percent of turnover + promotion discount, with the terms
 * frozen when the shift opened, then the hourly minimum tops the master up (the salon share may go
 * below zero). Tips stay apart. Without known terms the shares are not computed (sharesKnown false):
 * the screen shows «нет данных» instead of an invented 60/40 split (audit M17).
 */
export function computeShiftQuickMetrics(data: FinanceData | undefined): ShiftQuickMetrics {
    const items = data?.today.items || [];
    const shift = data?.today.shift;
    const totalAmount = calculateTotalServiceAmount(items);
    const totalConsumables = calculateTotalConsumables(items);
    const totalDiscount = calculateTotalDiscount(items);
    const percents = knownSharePercents(shift, data?.staffPercentMaster, data?.staffPercentSalon);
    const currentGuaranteed = data?.currentGuaranteedAmount ?? 0;
    if (!percents) {
        return { sharesKnown: false, totalAmount, totalConsumables, finalMasterShare: 0, finalSalonShare: 0, topupAmount: 0,
            baseMasterShare: 0, currentGuaranteed, totalTips: calculateTotalTips(items), totalDiscount };
    }
    const base = calculateBaseShares(totalAmount, totalConsumables, percents.master, percents.salon, totalDiscount);
    const shares = calculateDisplayShares(base.masterShare, base.salonShare, data?.currentGuaranteedAmount ?? null, true);
    return {
        sharesKnown: true,
        totalAmount,
        totalConsumables,
        finalMasterShare: shares.masterShare,
        finalSalonShare: shares.salonShare,
        topupAmount: calculateTopupAmount(currentGuaranteed, base.masterShare),
        baseMasterShare: base.masterShare,
        currentGuaranteed,
        totalTips: calculateTotalTips(items),
        totalDiscount,
    };
}
