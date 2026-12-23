import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { correctionNotes, parseVisitAmount, type CorrectionNote } from '@shared-client/bookingCorrection';
import type { BookingCorrectionRequestDto, VisitPaymentMethod } from '@shared-client/types';
import { formatVisitDate } from '@shared-client/visitFormat';

import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';
import { useToast } from '../contexts/ToastContext';
import { useLanguage } from '../i18n';
import { BOOKING_CORRECTION_ROOT, requestBookingCorrection } from '../lib/bookingCorrection';
import { getApiErrorCode, getApiErrorStatus, getErrorMessage } from '../lib/errors';
import { formatMoney } from '../screens/manage/opsKit/money';
import Button from './ui/Button';
import ChipGroup from './ui/ChipGroup';
import ErrorState from './ui/ErrorState';
import Input from './ui/Input';
import { KeyValueRow, ListGroup } from './ui/ListRow';
import Sheet from './ui/Sheet';
import { SkeletonBlock } from './ui/Skeleton';

const PAYMENTS: VisitPaymentMethod[] = ['cash', 'card', 'transfer'];
/** A typed price is counted once the owner pauses. */
const TYPING_PAUSE_MS = 400;
/** Somebody changed the shift, or the promotion of the visit, meanwhile: the new sums are read and confirmed again. */
const READ_AGAIN = ['shift_changed', 'amount_required'];

/** What the status becomes. */
type CorrectedStatus = 'paid' | 'no_show';
type Target = { bookingId: string; to: CorrectedStatus };

/**
 * The owner corrects «Выполнено» to «Не пришёл» or back within a day (docs/FINANCE_RULES.md), as the website's window: first what
 * would change (the shift before and after, the package or the promotion), then the correction. With the shift of the day closed the
 * price of a visit that enters it is asked here, unless a correction took it out before: then it returns as it was.
 */
function CorrectStatusSheet({ bookingId, to, visible, onClose }: Target & { visible: boolean; onClose: () => void }) {
    const { t } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const correct = useMutation({
        mutationFn: (body: BookingCorrectionRequestDto) => requestBookingCorrection(bookingId, body),
        onSuccess: () => {
            showToast(t('bookingCorrect.done'), 'success');
            onClose();
            // The shift, the packages, the reports and every list may show this visit: all of them are read again.
            void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== BOOKING_CORRECTION_ROOT });
        },
        onError: (failure) => {
            if (READ_AGAIN.includes(getApiErrorCode(failure) ?? '')) void queryClient.invalidateQueries({ queryKey: [BOOKING_CORRECTION_ROOT, bookingId] });
        },
    });
    const close = () => {
        if (correct.isPending) return;
        correct.reset();
        onClose();
    };
    return (
        <Sheet visible={visible} onClose={close} title={t(to === 'paid' ? 'bookingCorrect.titlePaid' : 'bookingCorrect.titleNoShow')} testID="correct-sheet">
            <Changes bookingId={bookingId} to={to} busy={correct.isPending} failure={correct.error} onSubmit={correct.mutate} onKeep={close} />
        </Sheet>
    );
}

/** The sheet with its own state, like useCancelReason: `correctStatus('no_show')` opens it, the screen renders `sheet`. */
export function useCorrectStatus(bookingId: string): { correctStatus: (to: CorrectedStatus) => void; sheet: ReactElement } {
    const [to, setTo] = useState<CorrectedStatus>('no_show');
    const [visible, setVisible] = useState(false);
    const correctStatus = useCallback((next: CorrectedStatus) => { setTo(next); setVisible(true); }, []);
    return { correctStatus, sheet: <CorrectStatusSheet bookingId={bookingId} to={to} visible={visible} onClose={() => setVisible(false)} /> };
}

/** Mounted with the open sheet, so every opening asks the server anew. */
function Changes({ bookingId, to, busy, failure, onSubmit, onKeep }: Target & {
    busy: boolean; failure: unknown; onSubmit: (body: BookingCorrectionRequestDto) => void; onKeep: () => void;
}) {
    const { t, locale } = useLanguage();
    const attended = to === 'paid';
    /** Null until the owner types: the price the visit had is counted then, or the price list. */
    const [typed, setTyped] = useState<string | null>(null);
    const [asked, setAsked] = useState<number | null>(null);
    const [chosen, setChosen] = useState<VisitPaymentMethod | null>(null);
    const price = typed === null ? null : parseVisitAmount(typed);
    const unreadable = typed !== null && price === null;
    useEffect(() => {
        if (price === null) return undefined;
        const timer = setTimeout(() => setAsked(price), TYPING_PAUSE_MS);
        return () => clearTimeout(timer);
    }, [price]);

    const question = (amount: number | null) => ({
        queryKey: [BOOKING_CORRECTION_ROOT, bookingId, to, amount] as const,
        queryFn: () => requestBookingCorrection(bookingId, { attended, ...(amount === null ? {} : { amount }) }),
        staleTime: 0,
        gcTime: 0,
    });
    const first = useQuery(question(null));
    const priced = useQuery({ ...question(asked), enabled: asked !== null, placeholderData: keepPreviousData });
    const query = asked === null ? first : priced;
    const data = query.data ?? first.data;
    const sum = first.data?.sum ?? null;
    const shift = data?.shift ?? null;
    // Nothing says the price of this visit: nothing to count until one is typed.
    const priceMissing = !!sum && typed === null && sum.base <= 0;
    const payment = chosen ?? PAYMENTS.find((one) => one === data?.line?.payment_method) ?? 'cash';
    const counted = !!data && !query.isError && !priceMissing && !unreadable;
    const ready = counted && asked === price && !query.isPlaceholderData && !query.isFetching;
    const status = getApiErrorStatus(query.error);
    const refused = status !== undefined && status >= 400 && status < 500 && status !== 429;
    const money = (value: number) => formatMoney(value, t);
    const say = (note: CorrectionNote) => t(`bookingCorrect.note.${note.kind}`, {
        amount: 'amount' in note ? money(note.amount) : '', name: 'name' in note ? note.name : '',
    });
    const change = (before: number, after: number) => (before === after ? money(after) : `${money(before)} → ${money(after)}`);

    const submit = () => {
        if (!ready || busy) return;
        onSubmit({
            attended, apply: true, ...(shift ? { revision: shift.revision } : {}), ...(data?.sum ? { amount: data.sum.base, payment_method: payment } : {}),
        });
    };

    return (
        <View style={styles.body}>
            <Text style={styles.hint}>{t('bookingCorrect.hint')}</Text>
            {sum ? (
                <View style={styles.body}>
                    <Input
                        label={t('bookingCorrect.amount')}
                        helperText={t('bookingCorrect.amountHint')}
                        error={unreadable && typed.trim() ? t('bookingCorrect.amountInvalid') : undefined}
                        keyboardType="decimal-pad"
                        value={typed ?? (sum.base > 0 ? String(sum.base) : '')}
                        onChangeText={setTyped}
                        editable={!busy}
                        testID="correct-amount"
                    />
                    {data?.line?.payment_method === 'package' ? null : (
                        <View style={styles.block}>
                            <Text style={styles.hint}>{t('bookingCorrect.payment')}</Text>
                            <ChipGroup
                                layout="wrap"
                                options={PAYMENTS.map((key) => ({ key, label: t(`bookingCorrect.pay.${key}`) }))}
                                value={payment}
                                onChange={setChosen}
                                disabled={busy}
                                accessibilityLabel={t('bookingCorrect.payment')}
                                testID="correct-payment"
                            />
                        </View>
                    )}
                </View>
            ) : null}
            {counted ? (
                <View style={[styles.body, ready ? null : styles.waiting]} accessibilityLiveRegion="polite" testID="correct-changes">
                    <View style={styles.notes}>
                        {correctionNotes(data, locale).map((note) => <Text key={note.kind} style={styles.note}>{say(note)}</Text>)}
                    </View>
                    {shift?.before && shift.after ? (
                        <View style={styles.block}>
                            <Text style={styles.heading} accessibilityRole="header">
                                {t(shift.status === 'closed' ? 'bookingCorrect.shiftClosed' : 'bookingCorrect.shiftOpen', { day: formatVisitDate(`${shift.day}T12:00:00Z`, locale, 'UTC') })}
                            </Text>
                            <ListGroup>
                                <KeyValueRow label={t('bookingCorrect.total')} value={change(shift.before.total, shift.after.total)} testID="correct-total" />
                                <KeyValueRow label={t('bookingCorrect.master')} value={change(shift.before.master, shift.after.master)} testID="correct-master" />
                                <KeyValueRow label={t('bookingCorrect.salon')} value={change(shift.before.salon, shift.after.salon)} testID="correct-salon" />
                            </ListGroup>
                            {shift.status === 'closed' ? <Text style={styles.hint}>{t('bookingCorrect.settle')}</Text> : null}
                        </View>
                    ) : null}
                </View>
            ) : null}
            {query.isError && refused ? (
                <Text style={styles.error} accessibilityRole="alert" testID="correct-refused">{getErrorMessage(query.error, t('bookingCorrect.loadError'), t)}</Text>
            ) : query.isError ? (
                <ErrorState
                    compact
                    title={getErrorMessage(query.error, t('bookingCorrect.loadError'), t)}
                    retryLabel={t('cabinet.ui.retry')}
                    onRetry={() => void query.refetch()}
                    testID="correct-load-error"
                />
            ) : data ? null : (
                <View style={styles.block} accessibilityLabel={t('bookingCorrect.loading')} testID="correct-loading">
                    <SkeletonBlock width="70%" height={20} />
                    <SkeletonBlock width="100%" height={120} />
                </View>
            )}
            {failure ? <Text style={styles.error} accessibilityRole="alert" testID="correct-error">{getErrorMessage(failure, t('bookingCorrect.error'), t)}</Text> : null}
            <View style={styles.block}>
                <Button title={t('bookingCorrect.submit')} size="lg" fullWidth onPress={submit} disabled={!ready || busy} loading={busy} testID="correct-confirm" />
                <Button title={t('bookingCorrect.keep')} variant="outline" size="lg" fullWidth onPress={onKeep} disabled={busy} testID="correct-keep" />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    body: { gap: space.lg },
    block: { gap: space.sm },
    notes: { gap: space.xs },
    note: { ...typeScale.body, color: colors.text.primary },
    heading: { ...typeScale.headline, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    // The sums of the price before: the new ones are on their way.
    waiting: { opacity: 0.5 },
    error: { ...typeScale.callout, color: colors.tone.danger.fg },
});
