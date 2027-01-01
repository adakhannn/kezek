import { useRef, useState } from 'react';
import {
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { LineCertificate } from '@shared-client/giftCertificates';

import KeyboardArea from '../../components/ui/KeyboardArea';
import Badge, { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import ButtonRow from '../../components/ui/ButtonRow';
import Card from '../../components/ui/Card';
import ChipGroup, { type ChipItem } from '../../components/ui/ChipGroup';
import EmptyState from '../../components/ui/EmptyState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField, { FieldRow } from '../../components/ui/FormField';
import { KeyValueRow, ListGroup } from '../../components/ui/ListRow';
import OfflineBanner from '../../components/ui/OfflineBanner';
import ScreenIntro from '../../components/ui/ScreenIntro';
import Section from '../../components/ui/Section';
import StatTile, { StatGrid } from '../../components/ui/StatTile';
import LineCertificateSheet, { certificateLine } from '../../components/LineCertificateSheet';
import { PaymentMethodField, TipField } from '../../components/ShiftLineFields';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';
import { translatePlural, useLanguage, type Translate } from '../../i18n';
import { shiftLineNotes, type ManualPaymentMethod, type ShiftPaymentMethod } from '../../lib/shiftLine';
import { formatDate, formatPrice, formatTime, workedTimeText } from '../../utils/format';
import PinnedNotesNotice from '../manage/clients/PinnedNotesNotice';
import { pinnedText, type PinnedByBooking } from '../manage/clients/clientNotes';
import type { FinanceData, ShiftClientDraft, ShiftItem, ShiftQuickMetrics } from './types';

type AddClientFormState = {
    showAddClient: boolean;
    editingItemIndex?: number | null;
    newClientName: string;
    newServiceName: string;
    newServiceAmount: string;
    newConsumablesAmount: string;
    newPaymentMethod: ShiftPaymentMethod;
    newTipAmount: string;
    /** Editing a saved booking row: its booking and client are fixed, the money can change. */
    editingBookingRow?: boolean;
    error?: string | null;
    /** The master's services as chips; choosing fills the service text and the amount. */
    serviceOptions?: readonly ChipItem<string>[];
    selectedServiceIds?: readonly string[];
    /** Today's bookings not in the shift yet (adding only); choosing links the row to the booking. */
    bookingOptions?: readonly ChipItem<string>[];
    linkedBookingId?: string | null;
};

type AddClientFormActions = {
    setShowAddClient: (value: boolean) => void;
    setNewClientName: (value: string) => void;
    setNewServiceName: (value: string) => void;
    setNewServiceAmount: (value: string) => void;
    setNewConsumablesAmount: (value: string) => void;
    setNewPaymentMethod: (value: ManualPaymentMethod) => void;
    setNewTipAmount: (value: string) => void;
    selectServices?: (ids: string[]) => void;
    pickBooking?: (bookingId: string) => void;
    resetForm: () => void;
    submit: () => void;
};

type ShiftQuickSectionsProps = {
    financeData: FinanceData;
    /** businesses.tz of the master's business: today and the times are on its clock (ARCH-11). */
    timeZone?: string | null;
    refreshing: boolean;
    isProcessingQueue: boolean;
    pendingQueueCount: number;
    commandsBlocked?: boolean;
    savingBlocked?: boolean;
    /** The form cannot be opened; a client being saved does not block the next one. */
    addBlocked?: boolean;
    /** A new client can be typed while the previous one is being saved. */
    typingFree?: boolean;
    drafts?: ShiftClientDraft[];
    onReopenDraft?: (draft: ShiftClientDraft) => void;
    reviewMessage?: string;
    reviewItems?: ShiftItem[];
    onRestoreDraft?: () => void;
    onDiscardDraft?: () => void;
    isOpening: boolean;
    isClosing: boolean;
    isAddingClient: boolean;
    metrics: ShiftQuickMetrics;
    addClientForm: AddClientFormState;
    addClientActions: AddClientFormActions;
    onRefresh: () => Promise<void>;
    onOpenShift: () => void;
    onCloseShift: () => void;
    onEditClient: (item: ShiftItem, itemIndex: number) => void;
    /** «Сертификат» of a saved line; absent when the business has no certificates. */
    onSetCertificate?: (itemId: string, code: string | null) => Promise<LineCertificate>;
    /** S4: remove a manually added client (with confirmation in the screen). */
    onDeleteClient?: (item: ShiftItem) => void;
    deletingClient?: boolean;
    /** «Важно»: pinned client notes of the lines with a booking (client card step 2). */
    pinned?: PinnedByBooking;
    /** «Карточка клиента» of a line with a booking. */
    onOpenClientCard?: (bookingId: string) => void;
    openingClientCardFor?: string | null;
};

type ShiftStatusMeta = {
    label: string;
    description: string;
    state: 'open' | 'closed' | 'idle';
};

/**
 * The master's shift of today: its state with the one main action (open the shift, then add a
 * client), the live numbers, the clients of the shift, and closing the shift separated at the end.
 */
export function ShiftQuickSections({
    financeData,
    timeZone,
    refreshing,
    isProcessingQueue,
    pendingQueueCount,
    commandsBlocked, savingBlocked, addBlocked = commandsBlocked, typingFree = false, drafts = [], onReopenDraft, reviewMessage, reviewItems, onRestoreDraft, onDiscardDraft,
    isOpening,
    isClosing,
    isAddingClient,
    metrics,
    addClientForm,
    addClientActions,
    onRefresh,
    onOpenShift,
    onCloseShift,
    onEditClient,
    onSetCertificate,
    onDeleteClient,
    deletingClient,
    pinned,
    onOpenClientCard,
    openingClientCardFor,
}: ShiftQuickSectionsProps) {
    const { t, locale } = useLanguage();
    const money = (amount: number) => formatPrice(amount, locale);
    const [certificateFor, setCertificateFor] = useState<string | null>(null);
    const shift = financeData.today.shift;
    const items = financeData.today.items || [];
    const isOpen = shift?.status === 'open';
    // Open: the live hours; closed: what the close recorded (0 for a very short shift); no shift: none.
    const workedHours = isOpen ? financeData.currentHoursWorked ?? null : shift?.hours_worked ?? null;
    const shiftMeta = getShiftStatusMeta(isOpen, !!shift, t);
    const isEditingClient = addClientForm.editingItemIndex != null;
    const sendLocked = !!savingBlocked || isAddingClient;
    const formLocked = sendLocked && !typingFree;
    // Once the server's row is in the list, it replaces the draft.
    const openDrafts = drafts.filter(draft => !items.some(item => item.id === draft.clientId));
    const scrollRef = useRef<ScrollView>(null);
    const serviceInputRef = useRef<TextInput>(null);
    const amountInputRef = useRef<TextInput>(null);
    const consumablesInputRef = useRef<TextInput>(null);
    const tipInputRef = useRef<TextInput>(null);
    const bookingRow = !!addClientForm.editingBookingRow;
    const canSubmit = !sendLocked && (bookingRow || !!addClientForm.newClientName.trim());
    const revealActiveField = () => {
        requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    };
    const som = t('staff.unit.som');

    return (
        <KeyboardArea
            style={styles.page}
        >
        <ScrollView
            ref={scrollRef}
            style={styles.page}
            contentContainerStyle={styles.content}
            refreshControl={(
                <RefreshControl
                    refreshing={refreshing}
                    onRefresh={() => void onRefresh()}
                    tintColor={colors.accent.fill}
                    colors={[colors.accent.fill]}
                    progressBackgroundColor={colors.surface.card}
                />
            )}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            automaticallyAdjustKeyboardInsets
            onContentSizeChange={() => {
                if (addClientForm.showAddClient) {
                    revealActiveField();
                }
            }}
        >
            {/* The header says "Моя смена": the screen starts with today's date. */}
            <ScreenIntro>{formatDate(new Date(), locale, timeZone)}</ScreenIntro>

            {financeData.isDayOff && !isOpen && !shift ? (
                <FeedbackBanner
                    variant="warning"
                    title={financeData.branchClosed ? t('branchClosed.today') : t('staff.shiftQuick.dayOffTitle')}
                    message={t(financeData.branchClosed ? 'staff.shiftQuick.branchClosedMessage' : 'staff.shiftQuick.dayOffMessage')}
                    compact
                />
            ) : null}

            <Card variant={isOpen ? 'accent' : 'plain'} padding="md" style={styles.status}>
                <View style={styles.statusTop}>
                    <View
                        style={[
                            styles.statusIcon,
                            shiftMeta.state === 'open' ? styles.statusIconOpen : shiftMeta.state === 'closed' ? styles.statusIconClosed : null,
                        ]}
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                    >
                        <Ionicons
                            name={shiftMeta.state === 'open' ? 'play' : shiftMeta.state === 'closed' ? 'checkmark-done' : 'time-outline'}
                            size={20}
                            color={shiftMeta.state === 'open' ? colors.tone.success.fg : shiftMeta.state === 'closed' ? colors.text.secondary : colors.tone.accent.fg}
                        />
                    </View>
                    <View style={styles.statusText} accessibilityRole="text" accessibilityLiveRegion="polite">
                        <Text style={styles.statusLabel}>{shiftMeta.label}</Text>
                        {/* On a day off the banner above explains it; "open the shift" would contradict it. */}
                        {financeData.isDayOff && !isOpen && !shift ? null : <Text style={styles.statusDescription}>{shiftMeta.description}</Text>}
                    </View>
                    <StatusPill
                        label={t(isOpen ? 'staff.status.open' : shift ? 'staff.status.closed' : 'staff.shiftQuick.notStarted')}
                        tone={isOpen ? 'success' : 'neutral'}
                    />
                </View>

                <View style={styles.timeline}>
                    <KeyValueRow label={t('staff.shiftQuick.openedAt')} value={shift?.opened_at ? formatTime(shift.opened_at, timeZone) : '—'} />
                    <KeyValueRow
                        label={t('staff.shiftQuick.worked')}
                        value={workedHours != null ? workedTimeText(workedHours, t) : '—'}
                    />
                </View>

                {pendingQueueCount > 0 && !reviewMessage ? (
                    <FeedbackBanner
                        variant="info"
                        compact
                        title={
                            isProcessingQueue
                                ? t('staff.shiftQuick.syncingOperations')
                                : translatePlural(t, 'staff.shiftQuick.operationsQueued', pendingQueueCount)
                        }
                        message={
                            isProcessingQueue
                                ? t('staff.shiftQuick.syncingWait')
                                : t('staff.shiftQuick.draftSaved')
                        }
                    />
                ) : null}

                {!isOpen && !shift && !financeData.isDayOff ? (
                    <Button
                        title={t('staff.shiftQuick.openShift')}
                        onPress={onOpenShift}
                        disabled={commandsBlocked || isOpening || financeData.isDayOff}
                        loading={isOpening}
                        size="lg"
                        fullWidth
                        leadingIcon={<Ionicons name="play" size={18} color={colors.accent.onFill} />}
                    />
                ) : null}
            </Card>

            {isOpen ? (
                // The master's own money comes first; the salon's share is not the master's figure
                // (docs/FINANCE_RULES.md glossary), the owner sees it in Finance.
                <Section title={t('staff.shiftQuick.metrics')}>
                    <View style={styles.kpis}>
                        <StatTile
                            label={t('staff.shiftQuick.master')}
                            value={metrics.sharesKnown ? money(metrics.finalMasterShare) : t('finance.noData')}
                            hint={
                                metrics.sharesKnown && metrics.currentGuaranteed > metrics.baseMasterShare
                                    ? [
                                        t('staff.shiftQuick.guarantee', { amount: money(metrics.currentGuaranteed) }),
                                        metrics.topupAmount > 0 ? `${t('finance.topup.master')}: ${money(metrics.topupAmount)}` : null,
                                    ].filter(Boolean).join(' · ')
                                    : undefined
                            }
                            icon="wallet-outline"
                            tone="success"
                            testID="shift-quick-earnings"
                        />
                        <StatGrid>
                            <StatTile
                                label={t('staff.turnover')}
                                value={money(metrics.totalAmount)}
                                hint={metrics.totalConsumables > 0 ? t('staff.shifts.consumablesAmount', { amount: money(metrics.totalConsumables) }) : undefined}
                                icon="trending-up-outline"
                            />
                            <StatTile label={t('staff.shiftQuick.clients')} value={String(items.length)} icon="people-outline" />
                            {metrics.totalTips > 0 ? (
                                <StatTile label={t('finance.tips')} value={money(metrics.totalTips)} hint={t('finance.tipHint')} icon="heart-outline" tone="success" />
                            ) : null}
                            {metrics.totalDiscount > 0 ? (
                                <StatTile label={t('finance.discount')} value={money(metrics.totalDiscount)} icon="pricetag-outline" testID="shift-quick-discount" />
                            ) : null}
                        </StatGrid>
                    </View>
                </Section>
            ) : null}

            {!isOpen && shift?.status === 'closed' ? (
                // After closing, the master still sees what the day brought: the stored final share.
                <Section title={t('staff.shiftQuick.summaryTitle')}>
                    <Card variant="plain" padding="md" style={styles.summary} testID="shift-closed-summary">
                        {shift.auto_closed ? (
                            <FeedbackBanner variant="warning" compact title={t('finance.autoClosed')} message={t('finance.autoClosedHintMaster')} />
                        ) : null}
                        <View accessibilityRole="text">
                            {shift.closed_at ? (
                                <Text style={styles.statusDescription}>
                                    {t('staff.shiftQuick.closedAtTime', { time: formatTime(shift.closed_at, timeZone) })}
                                </Text>
                            ) : null}
                            <Text style={styles.summaryEarned}>{t('staff.shiftQuick.youEarned', { amount: money(shift.master_share) })}</Text>
                        </View>
                        <View style={styles.timeline}>
                            <KeyValueRow label={t('staff.shiftQuick.clients')} value={String(items.length)} />
                            <KeyValueRow label={t('staff.turnover')} value={money(shift.total_amount)} />
                            {/* A very short shift: «0 мин», not hidden. */}
                            {shift.hours_worked != null ? (
                                <KeyValueRow label={t('staff.shiftQuick.worked')} value={workedTimeText(shift.hours_worked, t)} />
                            ) : null}
                            {shift.consumables_amount > 0 ? (
                                <KeyValueRow label={t('staff.consumables')} value={money(shift.consumables_amount)} />
                            ) : null}
                            {(shift.topup_amount ?? 0) > 0 ? (
                                <KeyValueRow label={t('finance.topup.master')} value={money(shift.topup_amount ?? 0)} />
                            ) : null}
                            {(shift.tips_amount ?? 0) > 0 ? (
                                <KeyValueRow label={t('finance.tips')} value={money(shift.tips_amount ?? 0)} />
                            ) : null}
                            {(shift.discount_amount ?? 0) > 0 ? (
                                <KeyValueRow label={t('finance.discount')} value={money(shift.discount_amount ?? 0)} />
                            ) : null}
                        </View>
                    </Card>
                </Section>
            ) : null}

            {isOpen ? (
                !addClientForm.showAddClient ? (
                    <Button
                        title={t('staff.shiftQuick.addClient')}
                        disabled={addBlocked}
                        onPress={() => addClientActions.setShowAddClient(true)}
                        size="lg"
                        fullWidth
                        leadingIcon={<Ionicons name="add" size={20} color={colors.accent.onFill} />}
                    />
                ) : (
                    <Section title={t(isEditingClient ? 'staff.shiftQuick.editTitle' : 'staff.shiftQuick.addTitle')}>
                        <Card variant="plain" padding="md" style={styles.form}>
                            {addClientForm.error ? (
                                <FeedbackBanner
                                    variant="danger"
                                    compact
                                    title={t('staff.shiftQuick.checkForm')}
                                    message={addClientForm.error}
                                    style={styles.formBanner}
                                />
                            ) : null}
                            {!isEditingClient && (addClientForm.bookingOptions?.length ?? 0) > 0 && addClientActions.pickBooking && addClientForm.bookingOptions ? (
                                <View style={styles.pick}>
                                    <Text style={styles.pickTitle} accessibilityRole="header">{t('staff.shiftQuick.pickBooking')}</Text>
                                    <ChipGroup
                                        layout="wrap"
                                        options={addClientForm.bookingOptions}
                                        value={addClientForm.linkedBookingId ?? null}
                                        onChange={addClientActions.pickBooking}
                                        accessibilityLabel={t('staff.shiftQuick.pickBooking')}
                                        disabled={formLocked}
                                        testID="shift-quick-booking-pick"
                                    />
                                </View>
                            ) : null}
                            {bookingRow ? (
                                <Text style={[styles.pickHint, styles.lockedHint]} testID="shift-quick-booking-locked">{t('finance.bookingLocked')}</Text>
                            ) : null}
                            <FormField
                                label={t('staff.client')}
                                placeholder={t('staff.shiftQuick.clientNamePlaceholder')}
                                editable={!formLocked && !bookingRow}
                                value={addClientForm.newClientName}
                                onChangeText={addClientActions.setNewClientName}
                                autoFocus={!bookingRow}
                                returnKeyType="next"
                                blurOnSubmit={false}
                                onFocus={revealActiveField}
                                onSubmitEditing={() => serviceInputRef.current?.focus()}
                            />
                            {!bookingRow && (addClientForm.serviceOptions?.length ?? 0) > 0 && addClientActions.selectServices && addClientForm.serviceOptions ? (
                                <View style={styles.pick}>
                                    <Text style={styles.pickTitle} accessibilityRole="header">{t('staff.shiftQuick.pickServices')}</Text>
                                    <ChipGroup
                                        multiple
                                        layout="wrap"
                                        options={addClientForm.serviceOptions}
                                        value={addClientForm.selectedServiceIds ?? []}
                                        onChange={addClientActions.selectServices}
                                        accessibilityLabel={t('staff.shiftQuick.pickServices')}
                                        disabled={formLocked}
                                        testID="shift-quick-service-pick"
                                    />
                                    <Text style={styles.pickHint}>{t('staff.shiftQuick.pickServicesHint')}</Text>
                                </View>
                            ) : null}
                            <FormField
                                ref={serviceInputRef}
                                label={t('staff.service')}
                                placeholder={t('staff.shiftQuick.servicePlaceholder')}
                                editable={!formLocked && !bookingRow}
                                value={addClientForm.newServiceName}
                                onChangeText={addClientActions.setNewServiceName}
                                returnKeyType="next"
                                blurOnSubmit={false}
                                onFocus={revealActiveField}
                                onSubmitEditing={() => amountInputRef.current?.focus()}
                            />
                            <FieldRow>
                                <FormField
                                    ref={amountInputRef}
                                    label={t('staff.shiftQuick.amountPlaceholder')}
                                    placeholder="0"
                                    accessibilityLabel={`${t('staff.shiftQuick.amountPlaceholder')}, ${som}`}
                                    suffix={som}
                                    editable={!formLocked}
                                    value={addClientForm.newServiceAmount}
                                    onChangeText={addClientActions.setNewServiceAmount}
                                    keyboardType="numeric"
                                    returnKeyType="next"
                                    blurOnSubmit={false}
                                    onFocus={revealActiveField}
                                    onSubmitEditing={() => consumablesInputRef.current?.focus()}
                                />
                                <FormField
                                    ref={consumablesInputRef}
                                    label={t('staff.consumables')}
                                    placeholder="0"
                                    accessibilityLabel={`${t('staff.consumables')}, ${som}`}
                                    suffix={som}
                                    editable={!formLocked}
                                    value={addClientForm.newConsumablesAmount}
                                    onChangeText={addClientActions.setNewConsumablesAmount}
                                    keyboardType="numeric"
                                    returnKeyType="next"
                                    blurOnSubmit={false}
                                    onFocus={revealActiveField}
                                    onSubmitEditing={() => tipInputRef.current?.focus()}
                                />
                            </FieldRow>
                            <PaymentMethodField
                                value={addClientForm.newPaymentMethod}
                                onChange={addClientActions.setNewPaymentMethod}
                                disabled={formLocked}
                            />
                            <TipField
                                ref={tipInputRef}
                                value={addClientForm.newTipAmount}
                                onChangeText={addClientActions.setNewTipAmount}
                                editable={!formLocked}
                                onFocus={revealActiveField}
                                onSubmitEditing={() => { if (canSubmit) addClientActions.submit(); }}
                            />
                            <ButtonRow mainLast="wide">
                                <Button title={t('staff.cancel')} onPress={addClientActions.resetForm} variant="outline" />
                                <Button
                                    title={t(isEditingClient ? 'staff.shiftQuick.saveChanges' : 'staff.shiftQuick.save')}
                                    onPress={addClientActions.submit}
                                    disabled={!canSubmit}
                                    loading={isAddingClient}
                                />
                            </ButtonRow>
                        </Card>
                    </Section>
                )
            ) : null}

            {openDrafts.length > 0 ? (
                <Section title={t('staff.shiftQuick.draftsTitle')}>
                    <ListGroup>
                        {openDrafts.map(draft => (
                            <View key={draft.clientId} style={styles.draft} testID={`shift-quick-draft-${draft.state}`}>
                                <Text style={styles.reviewTitle}>{[draft.item.clientName, draft.item.serviceName, money(draft.item.serviceAmount)].filter(Boolean).join(' · ')}</Text>
                                <Text style={draft.state === 'failed' ? styles.draftFailed : styles.reviewLine} accessibilityLiveRegion="polite">
                                    {draft.state === 'failed' ? draft.error : t('staff.shiftQuick.draftSaving')}
                                </Text>
                                {draft.state === 'failed' && onReopenDraft ? (
                                    <Button title={t('staff.shiftQuick.draftFix')} variant="outline" onPress={() => onReopenDraft(draft)} disabled={addClientForm.showAddClient} fullWidth />
                                ) : null}
                            </View>
                        ))}
                    </ListGroup>
                </Section>
            ) : null}

            {items.length > 0 ? (
                <Section title={t('staff.shiftQuick.clientsCount', { count: items.length })}>
                    <ListGroup>
                        {items.map((item, index) => (
                            <ClientRow
                                key={item.id || `${item.clientName}-${index}`}
                                timeZone={timeZone}
                                item={item}
                                itemIndex={index}
                                canEdit={isOpen && !commandsBlocked && !deletingClient}
                                onEditClient={onEditClient}
                                onCertificate={onSetCertificate ? setCertificateFor : undefined}
                                onDeleteClient={onDeleteClient}
                                important={pinned ? pinnedText(pinned, item.bookingId) : null}
                                onOpenClientCard={onOpenClientCard}
                                openingClientCard={!!item.bookingId && openingClientCardFor === item.bookingId}
                            />
                        ))}
                    </ListGroup>
                </Section>
            ) : null}

            {isOpen && items.length === 0 && openDrafts.length === 0 && !addClientForm.showAddClient ? (
                <EmptyState
                    compact
                    icon="people-outline"
                    title={t('staff.shiftQuick.emptyTitle')}
                    message={t('staff.shiftQuick.emptyMessage')}
                />
            ) : null}

            {reviewMessage ? (
                <Card variant="plain" padding="md" style={styles.review}>
                    <FeedbackBanner variant="warning" title={t('staff.shiftQuick.reviewTitle')} message={reviewMessage} compact />
                    {reviewItems ? (
                        <View style={styles.reviewDraft}>
                            <Text style={styles.reviewTitle}>{t('staff.shiftQuick.reviewDraft')}</Text>
                            {reviewItems.map((item, index) => (
                                <Text key={item.id ?? index} style={styles.reviewLine}>
                                    {t('staff.shiftQuick.reviewLine', {
                                        client: item.clientName,
                                        service: item.serviceName,
                                        amount: money(item.serviceAmount),
                                        consumables: money(item.consumablesAmount),
                                    })}
                                </Text>
                            ))}
                        </View>
                    ) : null}
                    <Button title={t('staff.shiftQuick.loadCurrent')} onPress={() => void onRefresh()} disabled={isProcessingQueue} fullWidth />
                    {onRestoreDraft ? (
                        <Button title={t('staff.shiftQuick.restoreDraft')} onPress={onRestoreDraft} disabled={isProcessingQueue} variant="outline" fullWidth />
                    ) : null}
                    {onDiscardDraft ? (
                        <Button title={t('staff.shiftQuick.discardDraft')} variant="ghost" onPress={onDiscardDraft} disabled={isProcessingQueue} fullWidth textStyle={styles.dangerText} />
                    ) : null}
                </Card>
            ) : pendingQueueCount > 0 || (isProcessingQueue && openDrafts.length === 0) ? (
                <OfflineBanner
                    compact
                    title={
                        isProcessingQueue
                            ? t('staff.shiftQuick.syncingQueue')
                            : t('staff.shiftQuick.offlineQueue', { count: pendingQueueCount })
                    }
                    message={
                        isProcessingQueue
                            ? t('staff.shiftQuick.syncingQueueMessage')
                            : t('staff.shiftQuick.queueMessage')
                    }
                    onRetry={() => void onRefresh()}
                />
            ) : null}

            {isOpen ? (
                // Closing ends the day's ledger: kept apart from the everyday actions at the end of the screen.
                <View style={styles.danger}>
                    <Button
                        title={t('staff.shiftQuick.closeShift')}
                        onPress={onCloseShift}
                        disabled={commandsBlocked || isClosing || addClientForm.showAddClient || drafts.length > 0}
                        loading={isClosing}
                        variant="danger"
                        fullWidth
                        leadingIcon={<Ionicons name="stop" size={18} color={colors.text.dangerButton} />}
                    />
                </View>
            ) : null}
        </ScrollView>
        {onSetCertificate ? <LineCertificateSheet line={certificateLine(items, certificateFor)} onClose={() => setCertificateFor(null)} onSet={onSetCertificate} /> : null}
        </KeyboardArea>
    );
}

/** One client of the shift: who, which service, the amount, where it came from, and its actions. */
function ClientRow({
    item,
    itemIndex,
    canEdit,
    onEditClient,
    onCertificate,
    onDeleteClient,
    timeZone,
    important,
    onOpenClientCard,
    openingClientCard,
}: {
    important?: string | null;
    onOpenClientCard?: (bookingId: string) => void;
    openingClientCard?: boolean;
    item: ShiftItem;
    itemIndex: number;
    canEdit: boolean;
    timeZone?: string | null;
    onEditClient: (item: ShiftItem, itemIndex: number) => void;
    onCertificate?: (itemId: string) => void;
    onDeleteClient?: (item: ShiftItem) => void;
}) {
    const { t, locale } = useLanguage();
    // A booking row is edited too (money, payment, tip) but never removed: the server keeps it.
    const canEditItem = canEdit && !!item.id;
    const fromBooking = !!item.bookingId;
    const notes = shiftLineNotes(item, (amount) => formatPrice(amount, locale), t);

    return (
        <View style={styles.client}>
            <View style={styles.clientTop}>
                <View style={[styles.clientIcon, fromBooking ? styles.clientIconBooking : null]}>
                    <Ionicons
                        name={fromBooking ? 'calendar-outline' : 'person-outline'}
                        size={18}
                        color={fromBooking ? colors.tone.success.fg : colors.tone.accent.fg}
                    />
                </View>
                <View style={styles.clientBody}>
                    <Text style={styles.clientName} numberOfLines={1}>{item.clientName || t('staff.client')}</Text>
                    {item.serviceName ? <Text style={styles.clientMeta} numberOfLines={1}>{item.serviceName}</Text> : null}
                    <View style={styles.clientTags}>
                        <Badge
                            label={t(fromBooking ? 'staff.shiftQuick.fromBooking' : 'staff.shiftQuick.addedManually')}
                            tone={fromBooking ? 'success' : 'neutral'}
                        />
                        {item.createdAt ? <Text style={styles.clientTime}>{formatTime(item.createdAt, timeZone)}</Text> : null}
                    </View>
                </View>
                <View style={styles.clientAmounts}>
                    <Text style={styles.clientAmount}>{item.serviceAmount > 0 ? formatPrice(item.serviceAmount, locale) : '—'}</Text>
                    {item.consumablesAmount > 0 ? (
                        <Text style={styles.clientMeta}>
                            {t('staff.shiftQuick.itemConsumables', { amount: formatPrice(item.consumablesAmount, locale) })}
                        </Text>
                    ) : null}
                </View>
            </View>
            {important ? (
                <View style={styles.clientNotes}>
                    <PinnedNotesNotice text={important} compact testID={`shift-line-pinned-${item.bookingId}`} />
                </View>
            ) : null}
            {notes.length > 0 ? (
                <View style={styles.clientNotes}>
                    {notes.map((note) => <Text key={note} style={styles.clientMeta}>{note}</Text>)}
                </View>
            ) : null}
            {canEditItem || (item.bookingId && onOpenClientCard) ? (
                <View style={styles.clientActions}>
                    {item.bookingId && onOpenClientCard ? (
                        <Button
                            title={t('clientCard.open')}
                            onPress={() => onOpenClientCard(item.bookingId as string)}
                            variant="ghost"
                            size="sm"
                            loading={openingClientCard}
                            leadingIcon={<Ionicons name="person-circle-outline" size={16} color={colors.tone.accent.fg} />}
                            accessibilityLabel={t('clientCard.open.a11y', { client: item.clientName || t('staff.client') })}
                            testID={`shift-line-card-${item.bookingId}`}
                        />
                    ) : null}
                    {canEditItem ? (
                        <Button
                            title={t('staff.shiftQuick.edit')}
                            onPress={() => onEditClient(item, itemIndex)}
                            variant="ghost"
                            size="sm"
                            leadingIcon={<Ionicons name="create-outline" size={16} color={colors.tone.accent.fg} />}
                            accessibilityLabel={t('staff.shiftQuick.edit')}
                        />
                    ) : null}
                    {canEditItem && item.id && onCertificate ? (
                        <Button
                            title={t('certificates.line.button')}
                            onPress={() => onCertificate(item.id as string)}
                            variant="ghost"
                            size="sm"
                            leadingIcon={<Ionicons name="gift-outline" size={16} color={colors.tone.accent.fg} />}
                            accessibilityLabel={`${t('certificates.line.open')}: ${item.clientName || t('staff.client')}`}
                            testID={`shift-line-certificate-${item.id}`}
                        />
                    ) : null}
                    {canEditItem && item.id && onDeleteClient && !fromBooking ? (
                        <Button
                            title={t('staff.shiftQuick.delete')}
                            onPress={() => onDeleteClient(item)}
                            variant="ghost"
                            size="sm"
                            leadingIcon={<Ionicons name="trash-outline" size={16} color={colors.tone.danger.fg} />}
                            textStyle={styles.dangerText}
                            accessibilityLabel={t('staff.shiftQuick.deleteA11y', { client: item.clientName || t('staff.client') })}
                        />
                    ) : null}
                </View>
            ) : null}
        </View>
    );
}

function getShiftStatusMeta(isOpen: boolean, hasShift: boolean, t: Translate): ShiftStatusMeta {
    if (isOpen) {
        return {
            label: t('staff.shiftQuick.activeLabel'),
            description: t('staff.shiftQuick.activeDescription'),
            state: 'open',
        };
    }

    if (hasShift) {
        return {
            label: t('staff.shiftQuick.closedLabel'),
            description: t('staff.shiftQuick.closedDescription'),
            state: 'closed',
        };
    }

    return {
        label: t('staff.shiftQuick.idleLabel'),
        description: t('staff.shiftQuick.idleDescription'),
        state: 'idle',
    };
}

const styles = StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.surface.page },
    content: {
        paddingHorizontal: layout.gutter,
        paddingTop: space.lg,
        paddingBottom: space.huge,
        gap: layout.sectionGap,
    },
    status: { gap: space.lg },
    statusTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
    statusIcon: {
        width: 44,
        height: 44,
        borderRadius: radii.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.tone.accent.bg,
    },
    statusIconOpen: { backgroundColor: colors.tone.success.bg },
    statusIconClosed: { backgroundColor: colors.tone.neutral.bg },
    statusText: { flex: 1, minWidth: 0, gap: space.xxs },
    statusLabel: { ...typeScale.headline, color: colors.text.primary },
    statusDescription: { ...typeScale.caption, color: colors.text.secondary },
    timeline: {
        paddingTop: space.xs,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
    kpis: { gap: space.sm },
    summary: { gap: space.md },
    summaryEarned: { ...typeScale.title, color: colors.tone.success.fg },
    form: { gap: 0 },
    formBanner: { marginBottom: space.lg },
    pick: { gap: space.sm, marginBottom: space.lg },
    pickTitle: { ...typeScale.overline, color: colors.text.tertiary },
    pickHint: { ...typeScale.caption, color: colors.text.secondary },
    lockedHint: { marginBottom: space.md },
    client: { paddingVertical: space.md, gap: space.xs },
    clientTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
    clientIcon: {
        width: 36,
        height: 36,
        borderRadius: radii.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.tone.accent.bg,
    },
    clientIconBooking: { backgroundColor: colors.tone.success.bg },
    clientBody: { flex: 1, minWidth: 0, gap: space.xxs },
    clientName: { ...typeScale.bodyStrong, color: colors.text.primary },
    clientMeta: { ...typeScale.caption, color: colors.text.secondary },
    clientTags: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xxs },
    clientTime: { ...typeScale.caption, color: colors.text.tertiary },
    clientAmounts: { alignItems: 'flex-end', gap: space.xxs },
    clientAmount: { ...typeScale.bodyStrong, color: colors.text.primary },
    clientNotes: { paddingLeft: 36 + space.md, gap: space.xxs },
    clientActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
    dangerText: { color: colors.tone.danger.fg },
    review: { gap: space.md },
    reviewDraft: { gap: space.xs },
    reviewTitle: { ...typeScale.bodyStrong, color: colors.text.primary },
    draft: { padding: space.md, gap: space.xs },
    draftFailed: { ...typeScale.caption, color: colors.tone.danger.fg },
    reviewLine: { ...typeScale.caption, color: colors.text.secondary },
    danger: {
        paddingTop: space.lg,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
});
