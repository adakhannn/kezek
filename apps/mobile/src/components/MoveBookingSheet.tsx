import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatInTimeZone } from 'date-fns-tz';
import { buildCancelReason, type CancelReasonCode } from '@core-domain/booking';
import { bookingMoveNeedsCall } from '@shared-client/bookingHistory';
import { formatTimeSlot } from '@shared-client/formatters';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { layout, radii, space, typeScale } from '../constants/theme';
import { useToast } from '../contexts/ToastContext';
import { useLanguage } from '../i18n';
import { bookingMoveKey, fetchBookingMoveOptions, moveBooking, type BookingMoveRequest } from '../lib/bookingMove';
import { rescheduleDays } from '../lib/bookingReschedule';
import { getApiErrorCode, getErrorMessage } from '../lib/errors';
import { groupSlotsByPartOfDay } from '../screens/booking/BookingStep5Time';
import { dayHeading, dayStripItems, monthCaption } from '../screens/booking/timeStepModel';
import { refreshAfterCancelRequest } from './bookingCancelRequests';
import CancelReasonFields from './CancelReasonFields';
import ClientContactActions from './ClientContactActions';
import Button from './ui/Button';
import ChipGroup from './ui/ChipGroup';
import DayStrip from './ui/DayStrip';
import ErrorState from './ui/ErrorState';
import MotionPressable from './ui/MotionPressable';
import { SkeletonBlock } from './ui/Skeleton';
import SlotGrid, { type SlotGridGroup } from './ui/SlotGrid';

type Props = {
    bookingId: string;
    startAt: string;
    timezone?: string | null;
    /** Answers this «Не смогу принять»: another master is offered first, the reason is already picked. */
    request?: { id: string; reasonCode: CancelReasonCode | null } | null;
    onClose: () => void;
};

/**
 * The business moves a client's booking (docs/BOOKING_CANCELLATION.md), as the website's dialog: the day, the master, the
 * time, the reason. Only masters of the branch who can do the visit and only free times; the branch, the services and the
 * length stay. Mount it to open it. A client whom no message reaches in time is told by the salon first.
 */
export default function MoveBookingSheet({ bookingId, startAt, timezone, request = null, onClose }: Props) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const tz = resolveBusinessTimeZone(timezone);
    const days = useMemo(() => rescheduleDays(tz), [tz]);
    const bookingDay = formatInTimeZone(new Date(startAt), tz, 'yyyy-MM-dd');
    const [day, setDay] = useState(days.includes(bookingDay) ? bookingDay : days[0]);
    const [chosenStaff, setChosenStaff] = useState<string | null>(null);
    const [start, setStart] = useState<string | null>(null);
    const [code, setCode] = useState<CancelReasonCode | null>(request?.reasonCode ?? null);
    const [text, setText] = useState('');
    const [told, setTold] = useState(false);
    const [mustTell, setMustTell] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const query = useQuery({ queryKey: bookingMoveKey(bookingId, day), queryFn: () => fetchBookingMoveOptions(bookingId, day), staleTime: 0, retry: 1 });
    const data = query.data;
    const staff = data?.staff ?? [];
    const anyFree = staff.some((one) => one.starts.length > 0);
    const master = staff.find((one) => one.id === chosenStaff)
        ?? (request ? staff.find((one) => !one.current && one.starts.length > 0) : undefined)
        ?? staff.find((one) => one.current) ?? staff[0];
    const starts = master?.starts ?? [];
    const picked = start && starts.includes(start) ? start : null;
    const reason = buildCancelReason(code, text);
    const askTold = !!data && (mustTell || bookingMoveNeedsCall(data, picked));

    const move = useMutation({
        mutationFn: (body: BookingMoveRequest) => moveBooking(bookingId, body),
        onSuccess: () => {
            refreshAfterCancelRequest(queryClient, bookingId);
            showToast(t('bookingMove.done'), 'success');
            onClose();
        },
        onError: (failure) => {
            setError(getErrorMessage(failure, t('bookingMove.error'), t));
            const kind = getApiErrorCode(failure);
            if (kind === 'move_client_unreachable' || kind === 'move_client_soon') setMustTell(true);
            if (kind === 'booking_slot_unavailable') {
                setStart(null);
                void query.refetch();
            }
        },
    });
    const busy = move.isPending;
    const close = () => { if (!busy) onClose(); };
    const submit = () => {
        if (!picked || !master || !reason) return;
        setError(null);
        move.mutate({
            start_at: picked, staff_id: master.id, ...reason,
            ...(request ? { cancel_request_id: request.id } : {}), ...(askTold ? { client_told: true } : {}),
        });
    };

    const parts = groupSlotsByPartOfDay(starts.map((iso) => ({ start_at: iso })), tz);
    const groups: SlotGridGroup[] = (['morning', 'afternoon', 'evening'] as const)
        .filter((part) => parts[part].length > 0)
        .map((part) => ({
            key: part,
            label: t(`booking.time.${part}`),
            slots: parts[part].map((slot) => ({ key: slot.start_at, label: formatTimeSlot(slot.start_at, tz) })),
        }));

    return (
        <Modal visible animationType="slide" transparent onRequestClose={close}>
            <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={styles.sheet} testID="move-sheet" accessibilityViewIsModal>
                    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
                        <View style={styles.block}>
                            <Text style={styles.title} accessibilityRole="header">{t('bookingMove.title')}</Text>
                            <Text style={styles.hint}>{t('bookingMove.hint')}</Text>
                        </View>
                        <View style={styles.block}>
                            <Text style={styles.hint}>{monthCaption(days, locale)}</Text>
                            <DayStrip
                                days={dayStripItems({ dates: days, today: days[0], locale, t, counts: null, countsLoading: false, isDayOff: () => false, live: null })}
                                value={day}
                                onChange={(value) => { setDay(value); setStart(null); setError(null); }}
                                accessibilityLabel={t('cabinet.details.rescheduleDay')}
                                testID="move-day"
                            />
                        </View>
                        <View style={styles.block}>
                            <Text style={styles.heading} accessibilityRole="header">{dayHeading(day, locale)}</Text>
                            {query.isError && !data ? (
                                <ErrorState
                                    compact
                                    title={getErrorMessage(query.error, t('bookingMove.loadError'), t)}
                                    retryLabel={t('cabinet.ui.retry')}
                                    onRetry={() => void query.refetch()}
                                    testID="move-load-error"
                                />
                            ) : !data ? (
                                <View style={styles.skeleton} accessibilityLabel={t('bookingMove.loading')} testID="move-loading">
                                    {Array.from({ length: 6 }, (_, index) => <SkeletonBlock key={index} width="31%" height={MIN_TOUCH_TARGET} radius={radii.chip} />)}
                                </View>
                            ) : (
                                <>
                                    <ChipGroup
                                        layout="wrap"
                                        options={staff.map((one) => ({ key: one.id, label: one.current ? `${one.name} · ${t('bookingMove.current')}` : one.name }))}
                                        value={master?.id ?? null}
                                        onChange={(id) => { setChosenStaff(id); setError(null); }}
                                        accessibilityLabel={t('bookingMove.master')}
                                        testID="move-master"
                                    />
                                    {starts.length > 0 ? (
                                        <SlotGrid groups={groups} value={picked} onChange={(value) => { setStart(value); setError(null); }} columns={3} layout="rows" testID="move-slot" />
                                    ) : (
                                        <Text style={styles.empty} accessibilityLiveRegion="polite" testID="move-empty">{t(anyFree ? 'bookingMove.emptyMaster' : 'bookingMove.empty')}</Text>
                                    )}
                                </>
                            )}
                        </View>
                        <View style={styles.block}>
                            <Text style={styles.heading} accessibilityRole="header">{t('bookingMove.reason')}</Text>
                            <CancelReasonFields code={code} text={text} onCode={setCode} onText={setText} />
                        </View>
                        {data && askTold ? (
                            <View style={styles.tell} testID="move-tell-client">
                                <Text style={styles.body}>{t(data.client_reachable ? 'bookingMove.tellSoon' : 'bookingMove.tellUnreachable')}</Text>
                                <ClientContactActions phone={data.client_phone} />
                                <MotionPressable
                                    onPress={() => setTold(!told)}
                                    style={styles.told}
                                    accessibilityRole="checkbox"
                                    accessibilityState={{ checked: told }}
                                    testID="move-told"
                                >
                                    <Ionicons name={told ? 'checkbox' : 'square-outline'} size={24} color={told ? colors.text.primary : colors.text.tertiary} />
                                    <Text style={styles.toldText}>{t('bookingMove.told')}</Text>
                                </MotionPressable>
                            </View>
                        ) : null}
                    </ScrollView>
                    <View style={styles.actions}>
                        {error ? <Text style={styles.error} accessibilityRole="alert" testID="move-error">{error}</Text> : null}
                        <Button
                            title={t('bookingMove.submit')}
                            size="lg"
                            onPress={submit}
                            disabled={!picked || !reason || busy || (askTold && !told)}
                            loading={busy}
                            fullWidth
                            testID="move-confirm"
                        />
                        <Button title={t('bookingMove.keep')} variant="outline" size="lg" onPress={close} disabled={busy} fullWidth testID="move-keep" />
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.surface.overlay },
    sheet: {
        maxHeight: '92%',
        backgroundColor: colors.surface.card,
        borderTopLeftRadius: radii.sheet,
        borderTopRightRadius: radii.sheet,
        paddingTop: space.lg,
        paddingBottom: space.xxl,
    },
    scroll: { flexGrow: 0, flexShrink: 1 },
    content: { paddingHorizontal: layout.gutter, gap: space.lg, paddingBottom: space.sm },
    block: { gap: space.sm },
    title: { ...typeScale.headline, color: colors.text.primary },
    heading: { ...typeScale.title, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    body: { ...typeScale.body, color: colors.text.primary },
    empty: { ...typeScale.body, color: colors.text.secondary, paddingVertical: space.sm },
    skeleton: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    tell: { gap: space.sm, borderWidth: 1, borderColor: colors.border.subtle, borderRadius: radii.card, padding: space.md },
    told: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: MIN_TOUCH_TARGET },
    toldText: { ...typeScale.body, color: colors.text.primary, flex: 1 },
    actions: { gap: space.sm, marginTop: space.md, paddingHorizontal: layout.gutter },
    error: { ...typeScale.callout, color: colors.tone.danger.fg },
});
