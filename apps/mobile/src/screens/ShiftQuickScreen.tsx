import { useMemo, useRef, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import Screen from '../components/ui/Screen';
import { SkeletonBlock, SkeletonCard } from '../components/ui/Skeleton';
import { StatGrid } from '../components/ui/StatTile';
import { useConfirm } from '../contexts/ConfirmContext';
import { useToast } from '../contexts/ToastContext';
import { useLanguage } from '../i18n';
import { getErrorMessage } from '../lib/errors';
import { linePaymentFields, linePaymentMethod, parseTipAmount, type ShiftPaymentMethod } from '../lib/shiftLine';
import { businessTodayYmd } from '../utils/businessWeek';
import { formatPrice } from '../utils/format';
import type { RootStackParamList } from '../navigation/types';
import { fetchBookingClient, openClientCardOf } from './manage/clients/bookingClient';
import { usePinnedNotes } from './manage/clients/clientNotes';
import { useBusinessSections } from './manage/sections/useBusinessSections';
import { readStaffDayAhead } from './queue/queueApi';
import { shiftCloseNotes } from './queue/shiftCloseNotes';
import { useStaffServices } from './staff/useStaffServices';
import { applyServiceSelection, bookingPicks, localizedServiceName, selectedServiceIds } from './shiftQuick/addClientPicks';
import { ShiftQuickSections } from './shiftQuick/ShiftQuickSections';
import { useShiftQuickScreenData } from './shiftQuick/useShiftQuickScreenData';
import { captureShiftLedger, createShiftClientId, followOwnSaves, isShiftLedgerSnapshot, ShiftCommandInReviewError } from './shiftQuick/commandProtocol';
import type { ShiftClientDraft, ShiftItem, ShiftLedgerSnapshot } from './shiftQuick/types';

type ShiftQuickNavigationProp = NativeStackNavigationProp<RootStackParamList, 'ShiftQuick'>;

export default function ShiftQuickScreen() {
    const navigation = useNavigation<ShiftQuickNavigationProp>();
    const { t, locale } = useLanguage();
    const [showAddClient, setShowAddClient] = useState(false);
    const [editingItemIndex, setEditingItemIndex] = useState<number | null>(null);
    const [editorBase, setEditorBase] = useState<ShiftLedgerSnapshot | null>(null);
    const [editingItemId, setEditingItemId] = useState<string | undefined>();
    const [draftClientId, setDraftClientId] = useState<string | undefined>();
    const [replacesQueuedAt, setReplacesQueuedAt] = useState<string | undefined>();
    const [newClientName, setNewClientName] = useState('');
    const [newServiceName, setNewServiceName] = useState('');
    const [newServiceAmount, setNewServiceAmount] = useState('');
    const [newConsumablesAmount, setNewConsumablesAmount] = useState('');
    const [newPaymentMethod, setNewPaymentMethod] = useState<ShiftPaymentMethod>('cash');
    const [newTipAmount, setNewTipAmount] = useState('');
    // The saved booking row being edited: its booking and client stay, the money can change.
    const [editingBookingId, setEditingBookingId] = useState<string | null>(null);
    const [addClientError, setAddClientError] = useState<string | null>(null);
    // The booking the new row comes from (quick pick); the row is then saved linked to it.
    const [linkedBookingId, setLinkedBookingId] = useState<string | null>(null);
    // New clients sent and not answered yet, or refused: the form is free for the next one meanwhile.
    const [drafts, setDrafts] = useState<ShiftClientDraft[]>([]);
    // «Закрыть смену» was pressed and the question is being put together.
    const [askingToClose, setAskingToClose] = useState(false);
    const formOpen = useRef(false);
    formOpen.current = showAddClient;
    const { confirm } = useConfirm();
    const { showToast } = useToast();

    const {
        staffInfo,
        staffLoading,
        needsSelection,
        financeData,
        isLoading,
        error,
        refreshing,
        isProcessingQueue,
        pendingQueueCount,
        reviewOperation, reviewItems, queueError, canRestoreDraft, reloadForReview, discardReviewedQueue, ownSaves, setCertificate,
        metrics,
        openShiftMutation,
        closeShiftMutation,
        addClientMutation,
        updateClientMutation,
        deleteClientMutation,
        onRefresh,
    } = useShiftQuickScreenData();

    // The business switched the certificates off and none is left to pay with.
    const certificatesOff = useBusinessSections(staffInfo?.id ? { staffId: staffInfo.id } : null).isOff('gift_certificates');
    // «Важно» on the shift lines with a booking: one pinned-notes call for the lines shown (client card step 2).
    const pinned = usePinnedNotes(staffInfo?.biz_id, (financeData?.today.items ?? []).map(item => item.bookingId));
    const [openingCardFor, setOpeningCardFor] = useState<string | null>(null);
    const openClientCard = async (bookingId: string) => {
        if (openingCardFor) return;
        setOpeningCardFor(bookingId);
        try {
            const client = await fetchBookingClient(bookingId);
            if (!client?.key) {
                showToast(t('clientCard.open.noPhone'), 'info');
                return;
            }
            openClientCardOf(navigation, { bizId: client.bizId, key: client.key }, { bookingId, tz: staffInfo?.business?.tz ?? null });
        } catch (cause) {
            showToast(getErrorMessage(cause, t('clientCard.loadError'), t), 'error');
        } finally {
            setOpeningCardFor(null);
        }
    };

    // The master's own services for the chips; without them (loading, offline) the text fields still work.
    const staffServices = useStaffServices(staffInfo?.id).data;
    const services = useMemo(() => staffServices ?? [], [staffServices]);
    const serviceOptions = useMemo(
        () => services.map(service => ({ key: service.id, label: localizedServiceName(service, locale) })),
        [services, locale],
    );
    const picks = useMemo(
        () => bookingPicks(financeData?.bookings, [...(financeData?.today.items ?? []), ...drafts.map(draft => draft.item)], services, locale, staffInfo?.business?.tz ?? null, t('staff.client')),
        [financeData, drafts, services, locale, staffInfo?.business?.tz, t],
    );

    const resetAddClientForm = () => {
        setShowAddClient(false);
        setNewClientName('');
        setNewServiceName('');
        setNewServiceAmount('');
        setNewConsumablesAmount('');
        setNewPaymentMethod('cash');
        setNewTipAmount('');
        setEditingBookingId(null);
        setAddClientError(null);
        setLinkedBookingId(null);
        setEditingItemIndex(null);
        setEditingItemId(undefined);
        setDraftClientId(undefined);
        setEditorBase(null);
        setReplacesQueuedAt(undefined);
    };

    const startAddClient = (show: boolean) => {
        if (!show) { resetAddClientForm(); return; }
        try {
            setEditorBase(captureShiftLedger(financeData, t));
            setDraftClientId(createShiftClientId());
            setShowAddClient(true);
        } catch (error) { showToast(getErrorMessage(error, t('staff.shiftQuick.refreshShift'), t), 'error'); }
    };

    const dropDraft = (clientId: string) => setDrafts(list => list.filter(draft => draft.clientId !== clientId));
    /** The refused client back in the form, as typed, on the revision it was sent with. */
    const reopenDraft = (draft: ShiftClientDraft, message: string) => {
        const { item } = draft;
        resetAddClientForm();
        dropDraft(draft.clientId);
        setEditorBase(draft.base);
        setDraftClientId(draft.clientId);
        setNewClientName(item.clientName);
        setNewServiceName(item.serviceName);
        setNewServiceAmount(item.serviceAmount ? String(item.serviceAmount) : '');
        setNewConsumablesAmount(item.consumablesAmount ? String(item.consumablesAmount) : '');
        setNewPaymentMethod(linePaymentMethod(item.paymentMethod));
        setNewTipAmount(item.tipAmount ? String(item.tipAmount) : '');
        setLinkedBookingId(item.bookingId ?? null);
        setAddClientError(message);
        setShowAddClient(true);
    };

    const startEditClient = (item: ShiftItem, itemIndex: number) => {
        if (!item.id) {
            return;
        }
        try { setEditorBase(captureShiftLedger(financeData, t)); }
        catch (error) { showToast(getErrorMessage(error, t('staff.shiftQuick.refreshShift'), t), 'error'); return; }
        setEditingItemId(item.id);
        setDraftClientId(undefined);
        setReplacesQueuedAt(undefined);
        setEditingItemIndex(itemIndex);
        setShowAddClient(true);
        setNewClientName(item.clientName);
        setNewServiceName(item.serviceName);
        setNewServiceAmount(item.serviceAmount ? String(item.serviceAmount) : '');
        setNewConsumablesAmount(item.consumablesAmount ? String(item.consumablesAmount) : '');
        setNewPaymentMethod(linePaymentMethod(item.paymentMethod));
        setNewTipAmount(item.tipAmount ? String(item.tipAmount) : '');
        setEditingBookingId(item.bookingId ?? null);
        setAddClientError(null);
    };

    // S4: remove a client added by mistake. The same revision-checked ledger command as an edit:
    // offline it waits in the queue, a conflict goes to review, booking rows stay read-only.
    const handleDeleteClient = async (item: ShiftItem) => {
        if (item.bookingId || !item.id) return;
        const itemId = item.id;
        let base: ShiftLedgerSnapshot;
        try { base = captureShiftLedger(financeData, t); }
        catch (error) { showToast(getErrorMessage(error, t('staff.shiftQuick.refreshShift'), t), 'error'); return; }
        const accepted = await confirm({
            title: t('staff.shiftQuick.deleteConfirmTitle'),
            message: t('staff.shiftQuick.deleteConfirmMessage', { client: item.clientName || t('staff.client') }),
            confirmLabel: t('staff.shiftQuick.delete'),
            cancelLabel: t('staff.cancel'),
            variant: 'danger',
        });
        if (!accepted) return;
        deleteClientMutation.mutate({ base, itemId }, {
            onSuccess: (result) => {
                if (editingItemId === itemId) resetAddClientForm();
                showToast(t(result.queued ? 'staff.shiftQuick.deleteQueued' : 'staff.shiftQuick.deleteSuccess'), result.queued ? 'warning' : 'success');
            },
            onError: (mutationError) => showToast(getErrorMessage(mutationError, t('staff.shiftQuick.deleteError'), t), 'error'),
        });
    };

    const handleOpenShift = () => {
        if (financeData?.isDayOff) {
            showToast(t('staff.shiftQuick.dayOffToast'), 'warning');
            return;
        }

        openShiftMutation.mutate();
    };

    const handleCloseShift = async () => {
        let base: ShiftLedgerSnapshot;
        try { base = captureShiftLedger(financeData, t); }
        catch (error) { showToast(getErrorMessage(error, t('staff.shiftQuick.refreshShift'), t), 'error'); return; }
        // Who is still ahead: the live queue ends with the shift of today, the bookings by time stay (docs/WALK_IN_QUEUE.md §4.8).
        const tz = staffInfo?.business?.tz;
        let notes: string | null = null;
        if (staffInfo && financeData?.today.shift?.shift_date === businessTodayYmd(resolveBusinessTimeZone(tz))) {
            setAskingToClose(true);
            notes = shiftCloseNotes(await readStaffDayAhead(staffInfo.id), t, tz, 'own');
            setAskingToClose(false);
        }
        // The master sees what they close with: clients, turnover and their earnings.
        const totals = t('staff.shiftQuick.closeConfirmTotals', {
            clients: String(base.items.length),
            turnover: formatPrice(metrics.totalAmount, locale),
            earned: metrics.sharesKnown ? formatPrice(metrics.finalMasterShare, locale) : t('finance.noData'),
        });
        const shouldClose = await confirm({
            title: t('staff.shiftQuick.closeConfirmTitle'),
            message: [`${totals} ${t('staff.shiftQuick.closeConfirmMessage')}`, notes].filter(Boolean).join('\n\n'),
            confirmLabel: t('staff.shiftQuick.closeConfirmLabel'),
            cancelLabel: t('staff.cancel'),
            variant: 'danger',
        });

        if (!shouldClose) {
            return;
        }

        closeShiftMutation.mutate(base);
    };

    const restoreDraft = async () => {
        if (!canRestoreDraft || !reviewOperation?.edit) return;
        try {
            const fresh = await reloadForReview();
            const base = captureShiftLedger(fresh, t);
            if (!isShiftLedgerSnapshot(reviewOperation.data) || base.expectedShiftId !== reviewOperation.data.expectedShiftId) {
                throw new Error(t('staff.shiftQuick.draftOtherShift'));
            }
            const { item } = reviewOperation.edit;
            // A lost response may already have created this exact draft row. Use its
            // stable identity when the user explicitly reviews it, not a duplicate add.
            const itemId = reviewOperation.edit.itemId ?? (item.clientId && base.items.some(entry => entry.id === item.clientId) ? item.clientId : undefined);
            const index = itemId ? base.items.findIndex(entry => entry.id === itemId) : -1;
            if (itemId && index < 0) {
                throw new Error(t('staff.shiftQuick.draftRowGone'));
            }
            setEditorBase(base);
            setEditingItemId(itemId);
            setDraftClientId(itemId ? undefined : item.clientId);
            setEditingItemIndex(itemId ? index : null);
            setReplacesQueuedAt(reviewOperation.timestamp);
            setNewClientName(item.clientName);
            setNewServiceName(item.serviceName);
            setNewServiceAmount(String(item.serviceAmount));
            setNewConsumablesAmount(String(item.consumablesAmount));
            setNewPaymentMethod(linePaymentMethod(item.paymentMethod ?? (itemId ? base.items[index].paymentMethod : undefined)));
            setNewTipAmount(item.tipAmount ? String(item.tipAmount) : '');
            setEditingBookingId(itemId ? base.items[index].bookingId ?? null : null);
            setLinkedBookingId(itemId ? null : item.bookingId ?? null);
            setShowAddClient(true);
            setAddClientError(t('staff.shiftQuick.draftReviewHint'));
        } catch (error) { showToast(getErrorMessage(error, t('staff.shiftQuick.loadCurrentError'), t), 'error'); }
    };
    const discardDraft = async () => {
        const accepted = await confirm({ title: t('staff.shiftQuick.discardTitle'),
            message: t('staff.shiftQuick.discardMessage'),
            confirmLabel: t('staff.shiftQuick.discardConfirm'), cancelLabel: t('staff.cancel'), variant: 'danger' });
        if (!accepted) return;
        try {
            await reloadForReview();
            await discardReviewedQueue();
            resetAddClientForm();
        } catch (error) { showToast(getErrorMessage(error, t('staff.shiftQuick.checkError'), t), 'error'); }
    };

    const handleSaveClient = () => {
        // A booking row keeps the client of its booking, even an unnamed one.
        if (!newClientName.trim() && !editingBookingId) {
            setAddClientError(t('staff.shiftQuick.clientNameRequired'));
            return;
        }
        if (!editorBase) { setAddClientError(t('staff.shiftQuick.reopenForm')); return; }

        const serviceAmount = newServiceAmount.trim() ? Number(newServiceAmount) : 0;
        const consumablesAmount = newConsumablesAmount.trim() ? Number(newConsumablesAmount) : 0;
        const tipAmount = parseTipAmount(newTipAmount);
        if (![serviceAmount, consumablesAmount].every(value => Number.isFinite(value) && value >= 0 && value <= 100000000) || tipAmount === null) {
            setAddClientError(t('staff.shiftQuick.amountRange'));
            return;
        }
        const item = {
            ...(draftClientId ? { clientId: draftClientId } : {}),
            clientName: newClientName.trim(),
            serviceName: newServiceName.trim(),
            serviceAmount,
            consumablesAmount,
            bookingId: editingItemIndex == null ? linkedBookingId : editingBookingId,
            ...linePaymentFields(newPaymentMethod, tipAmount),
        };

        setAddClientError(null);
        if (editingItemIndex != null) {
            updateClientMutation.mutate(
                {
                    base: editorBase, itemId: editingItemId, item, replacesQueuedAt,
                },
                {
                    onSuccess: (result) => {
                        resetAddClientForm();
                        showToast(t(result.queued ? 'staff.shiftQuick.editQueued' : 'staff.shiftQuick.editSuccess'), result.queued ? 'warning' : 'success');
                    },
                    onError: (mutationError) => {
                        setAddClientError(
                            getErrorMessage(mutationError, t('staff.shiftQuick.editError'), t),
                        );
                    },
                },
            );
            return;
        }

        if (draftClientId && !replacesQueuedAt) {
            const draft: ShiftClientDraft = { clientId: draftClientId, base: followOwnSaves(editorBase, ownSaves.current), item, state: 'saving' };
            setDrafts(list => [...list, draft]);
            resetAddClientForm();
            addClientMutation.mutate({ base: draft.base, item }, {
                onSuccess: (result) => {
                    dropDraft(draft.clientId);
                    showToast(t(result.queued ? 'staff.shiftQuick.addQueued' : 'staff.shiftQuick.addSuccess'), result.queued ? 'warning' : 'success');
                },
                onError: (mutationError) => {
                    const message = getErrorMessage(mutationError, t('staff.shiftQuick.addError'), t);
                    // The review card already holds this client and says what to do.
                    if (mutationError instanceof ShiftCommandInReviewError) { dropDraft(draft.clientId); showToast(message, 'error'); return; }
                    if (!formOpen.current) { reopenDraft(draft, message); return; }
                    setDrafts(list => list.map(entry => entry.clientId === draft.clientId ? { ...entry, state: 'failed', error: message } : entry));
                },
            });
            return;
        }

        addClientMutation.mutate(
            { base: editorBase, item, replacesQueuedAt },
            {
                onSuccess: (result) => {
                    resetAddClientForm();
                    showToast(
                        t(result.queued ? 'staff.shiftQuick.addQueued' : 'staff.shiftQuick.addSuccess'),
                        result.queued ? 'warning' : 'success',
                    );
                },
                onError: (mutationError) => {
                    setAddClientError(
                        getErrorMessage(mutationError, t('staff.shiftQuick.addError'), t),
                    );
                },
            },
        );
    };

    const loading = (
        <Screen testID="shift-quick-loading">
            <SkeletonBlock width="50%" height={14} />
            <SkeletonCard lines={3} />
            <StatGrid>
                <SkeletonBlock height={84} radius={16} />
                <SkeletonBlock height={84} radius={16} />
            </StatGrid>
        </Screen>
    );

    if (staffLoading || (isLoading && !financeData)) {
        return loading;
    }

    if (needsSelection) {
        return (
            <Screen>
                <EmptyState
                    icon="briefcase-outline"
                    title={t('staff.chooseBusinessOnTab', { tab: t('nav.staffTab') })}
                    message={t('staff.shiftQuick.chooseBusinessMessage')}
                    action={
                        <Button
                            title={t('staff.openTab', { tab: t('nav.staffTab') })}
                            onPress={() => navigation.popTo('Main', { screen: 'Staff' })}
                            fullWidth
                        />
                    }
                />
            </Screen>
        );
    }

    if (!staffInfo) {
        return (
            <Screen>
                <EmptyState
                    icon="briefcase-outline"
                    title={t('staff.notStaff')}
                    message={t('staff.shiftQuick.notStaffMessage')}
                />
            </Screen>
        );
    }

    if (error && !financeData) {
        return (
            <Screen refreshing={refreshing} onRefresh={onRefresh}>
                <ErrorState
                    title={t('staff.shiftQuick.loadErrorTitle')}
                    message={t('staff.shiftQuick.loadErrorMessage')}
                    retryLabel={t('staff.shiftQuick.refresh')}
                    onRetry={() => void onRefresh()}
                />
            </Screen>
        );
    }

    if (!financeData) {
        return loading;
    }

    return (
        <ShiftQuickSections
            financeData={financeData}
            timeZone={staffInfo.business?.tz ?? null}
            refreshing={refreshing}
            isProcessingQueue={isProcessingQueue}
            pendingQueueCount={pendingQueueCount}
            reviewMessage={queueError ?? reviewOperation?.reason ?? (reviewOperation ? t('staff.shiftQuick.reviewFallback') : undefined)}
            reviewItems={reviewItems}
            onRestoreDraft={canRestoreDraft ? () => void restoreDraft() : undefined}
            onDiscardDraft={reviewOperation ? () => void discardDraft() : undefined}
            commandsBlocked={isProcessingQueue || pendingQueueCount > 0 || !!queueError}
            addBlocked={pendingQueueCount > 0 || !!queueError || (isProcessingQueue && !drafts.some(draft => draft.state === 'saving'))}
            typingFree={editingItemIndex == null && !replacesQueuedAt}
            drafts={drafts}
            onReopenDraft={(draft) => reopenDraft(draft, draft.error ?? t('staff.shiftQuick.addError'))}
            savingBlocked={isProcessingQueue || !!queueError || (pendingQueueCount > 0 && !replacesQueuedAt)}
            isOpening={openShiftMutation.isPending}
            isClosing={closeShiftMutation.isPending || askingToClose}
            isAddingClient={addClientMutation.isPending || updateClientMutation.isPending}
            deletingClient={deleteClientMutation.isPending}
            metrics={metrics}
            addClientForm={{
                showAddClient,
                editingItemIndex,
                newClientName,
                newServiceName,
                newServiceAmount,
                newConsumablesAmount,
                newPaymentMethod,
                newTipAmount,
                editingBookingRow: !!editingBookingId,
                error: addClientError,
                serviceOptions,
                selectedServiceIds: selectedServiceIds(newServiceName, services),
                bookingOptions: picks.map(pick => ({ key: pick.id, label: pick.label })),
                linkedBookingId,
            }}
            addClientActions={{
                setShowAddClient: startAddClient,
                setNewClientName: (value) => {
                    setAddClientError(null);
                    setNewClientName(value);
                },
                setNewServiceName: (value) => {
                    setAddClientError(null);
                    setNewServiceName(value);
                },
                setNewServiceAmount: (value) => {
                    setAddClientError(null);
                    setNewServiceAmount(value);
                },
                setNewConsumablesAmount: (value) => {
                    setAddClientError(null);
                    setNewConsumablesAmount(value);
                },
                setNewPaymentMethod: (value) => {
                    setAddClientError(null);
                    setNewPaymentMethod(value);
                },
                setNewTipAmount: (value) => {
                    setAddClientError(null);
                    setNewTipAmount(value);
                },
                selectServices: (ids) => {
                    setAddClientError(null);
                    const next = applyServiceSelection(ids, services, locale);
                    setNewServiceName(next.serviceName);
                    if (next.amount != null) setNewServiceAmount(String(next.amount));
                },
                pickBooking: (bookingId) => {
                    setAddClientError(null);
                    // The chosen chip again unlinks the row and keeps what was filled in.
                    if (bookingId === linkedBookingId) { setLinkedBookingId(null); return; }
                    const pick = picks.find(entry => entry.id === bookingId);
                    if (!pick) return;
                    setLinkedBookingId(pick.id);
                    setNewClientName(pick.clientName);
                    if (pick.serviceName) setNewServiceName(pick.serviceName);
                    if (pick.amount != null) setNewServiceAmount(String(pick.amount));
                },
                resetForm: resetAddClientForm,
                submit: handleSaveClient,
            }}
            pinned={pinned}
            onOpenClientCard={(bookingId) => void openClientCard(bookingId)}
            openingClientCardFor={openingCardFor}
            onEditClient={startEditClient}
            onSetCertificate={certificatesOff ? undefined : setCertificate}
            onDeleteClient={(item) => void handleDeleteClient(item)}
            onRefresh={onRefresh}
            onOpenShift={handleOpenShift}
            onCloseShift={handleCloseShift}
        />
    );
}

