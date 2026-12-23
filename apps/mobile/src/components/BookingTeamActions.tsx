import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isCorrectable } from '@shared-client/bookingCorrection';
import { formatVisitWhen } from '@shared-client/visitFormat';

import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';
import { useToast } from '../contexts/ToastContext';
import { useLanguage } from '../i18n';
import { getErrorMessage } from '../lib/errors';
import { bookingHistoryKey, fetchBookingHistory } from './BookingHistorySection';
import { cancelRequestReason, cancelTeamBooking, refreshAfterCancelRequest, sendCancelRequestStep } from './bookingCancelRequests';
import { useCancelReason } from './CancelReasonSheet';
import { useCorrectStatus } from './CorrectStatusSheet';
import MoveBookingSheet from './MoveBookingSheet';
import Button from './ui/Button';
import Card from './ui/Card';

/**
 * What the team may do about a visit that will not happen (docs/BOOKING_CANCELLATION.md), as on the website: a master
 * says «Не смогу принять» or takes it back, a manager decides or moves it, whoever may cancel cancels with a reason. The server says
 * what the reader may do now, with the booking's history; an older server says nothing and nothing is drawn. A finished visit has none
 * of it: its owner corrects a wrong «Выполнено» or «Не пришёл» for a day (docs/FINANCE_RULES.md), the others read who can and until when.
 * `ownActions`: the screen has its own buttons for a cancellation and a correction. `openMove`: the move opens at once, and only once.
 */
export default function BookingTeamActions({ bookingId, startAt, timezone, ownActions = false, openMove = false }: {
    bookingId: string; startAt: string; timezone?: string | null; ownActions?: boolean; openMove?: boolean;
}) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const { askReason, sheet } = useCancelReason();
    const { correctStatus, sheet: correctionSheet } = useCorrectStatus(bookingId);
    const [moving, setMoving] = useState(false);
    const queryClient = useQueryClient();
    const { data } = useQuery({ queryKey: bookingHistoryKey(bookingId), queryFn: () => fetchBookingHistory(bookingId), retry: 1 });
    const step = useMutation({
        mutationFn: (run: () => Promise<unknown>) => run(),
        onError: (error) => showToast(getErrorMessage(error, t('cancelRequest.error'), t), 'error'),
        // After a refusal too: the booking may have changed meanwhile.
        onSettled: () => refreshAfterCancelRequest(queryClient, bookingId),
    });

    const request = data?.request;
    const actions = data?.actions;
    const canMove = actions?.can_move === true;
    const moveOffered = useRef(false);
    useEffect(() => {
        if (!openMove || !canMove || moveOffered.current) return;
        moveOffered.current = true;
        setMoving(true);
    }, [openMove, canMove]);
    const correction = !ownActions && isCorrectable(data?.correction?.until) ? data?.correction ?? null : null;
    const busy = step.isPending;
    const canCancel = !ownActions && actions?.can_cancel === true && !actions.can_decide;
    if (!moving && !correction && !actions?.can_request && !canCancel && !canMove && !(request && (actions?.can_decide || actions?.can_withdraw))) return null;
    const correctUntil = correction ? formatVisitWhen(correction.until, null, locale, timezone) : '';

    const ask = async () => {
        const reason = await askReason({
            title: t('cancelRequest.askTitle'), message: t('cancelRequest.askHint'), submitLabel: t('cancelRequest.askSubmit'), mode: 'request',
        });
        if (reason) step.mutate(() => sendCancelRequestStep(bookingId, { action: 'request', ...reason }));
    };
    const cancel = async () => {
        const reason = await askReason();
        if (reason) step.mutate(() => cancelTeamBooking(bookingId, reason));
    };
    const accept = async (requestId: string, code: string) => {
        const reason = await askReason({
            title: t('cancelReason.title'), message: t('cancelReason.hint'), submitLabel: t('cancelReason.submit'),
            // The master's own words are for the managers, not for the client: only a ready-made reason is carried over.
            initialCode: code === 'other' ? null : request?.reason_code,
        });
        if (reason) step.mutate(() => sendCancelRequestStep(bookingId, { action: 'accept', request_id: requestId, ...reason }));
    };

    return (
        <View style={styles.block} testID="booking-team-actions">
            {request && (actions?.can_decide || actions?.can_withdraw) ? (
                <Card variant="plain" padding="md" style={styles.card}>
                    <Text style={styles.title} accessibilityRole="header">
                        {!actions.can_decide ? t('cancelRequest.sentTitle')
                            : request.staff_name ? t('cancelRequest.title', { name: request.staff_name }) : t('cancelRequest.titleNoName')}
                    </Text>
                    <Text style={styles.reason}>{t('cancelRequest.reason', { reason: cancelRequestReason(request, t) })}</Text>
                    <Text style={styles.hint}>{t(actions.can_decide ? 'cancelRequest.decideHint' : 'cancelRequest.sentHint')}</Text>
                    {actions.can_decide ? (
                        <>
                            {canMove ? (
                                <Button title={t('bookingMove.decide')} size="lg" fullWidth disabled={busy} onPress={() => setMoving(true)} testID="booking-request-move" />
                            ) : null}
                            <Button
                                title={t('cancelRequest.decline')}
                                variant="outline"
                                size="lg"
                                fullWidth
                                disabled={busy}
                                onPress={() => step.mutate(() => sendCancelRequestStep(bookingId, { action: 'decline', request_id: request.id }))}
                                testID="booking-request-decline"
                            />
                            <Button
                                title={t('cancelRequest.accept')}
                                variant="danger"
                                size="lg"
                                fullWidth
                                disabled={busy}
                                onPress={() => void accept(request.id, request.reason_code)}
                                testID="booking-request-accept"
                            />
                        </>
                    ) : (
                        <Button
                            title={t('cancelRequest.withdraw')}
                            variant="outline"
                            size="lg"
                            fullWidth
                            disabled={busy}
                            onPress={() => step.mutate(() => sendCancelRequestStep(bookingId, { action: 'withdraw' }))}
                            testID="booking-request-withdraw"
                        />
                    )}
                </Card>
            ) : null}
            {actions?.can_request ? (
                <Button title={t('cancelRequest.ask')} variant="outline" size="lg" fullWidth disabled={busy} onPress={() => void ask()} testID="booking-request-open" />
            ) : null}
            {canMove && !actions?.can_decide ? (
                <Button title={t('bookingMove.open')} variant="outline" size="lg" fullWidth disabled={busy} onPress={() => setMoving(true)} testID="booking-team-move" />
            ) : null}
            {canCancel ? (
                <Button title={t('cancelReason.submit')} variant="danger" size="lg" fullWidth disabled={busy} onPress={() => void cancel()} testID="booking-team-cancel" />
            ) : null}
            {correction?.allowed ? (
                <View style={styles.correction}>
                    <Button title={t('bookingCorrect.open')} variant="outline" size="lg" fullWidth onPress={() => correctStatus(correction.to)} testID="booking-correct" />
                    <Text style={[styles.hint, styles.centered]}>{t('bookingCorrect.until', { when: correctUntil })}</Text>
                </View>
            ) : correction ? (
                <Text style={styles.hint} testID="booking-correct-owner">{t('bookingCorrect.ownerOnly', { when: correctUntil })}</Text>
            ) : null}
            {sheet}
            {correctionSheet}
            {moving ? (
                <MoveBookingSheet
                    bookingId={bookingId}
                    startAt={startAt}
                    timezone={timezone}
                    // As with a cancellation, the master's own words are never carried into what the client reads.
                    request={actions?.can_decide && request ? { id: request.id, reasonCode: request.reason_code === 'other' ? null : request.reason_code } : null}
                    onClose={() => setMoving(false)}
                />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    block: { gap: space.md },
    card: { gap: space.sm },
    title: { ...typeScale.title, color: colors.text.primary },
    reason: { ...typeScale.body, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    correction: { gap: space.xs },
    centered: { textAlign: 'center' },
});
