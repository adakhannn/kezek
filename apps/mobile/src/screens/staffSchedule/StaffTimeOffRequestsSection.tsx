import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    timeOffRequestProblem, TIME_OFF_REQUEST_TEXT_MAX, type TimeOffRequest, type TimeOffRequestStatus,
} from '@shared-client/timeOffRequests';

import { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import Section from '../../components/ui/Section';
import { space } from '../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { staffErrorMessage } from '../manageStaff/errors';
import { DateStepper, dmy, ui } from '../manageStaff/ui';
import { askTimeOff, fetchMyTimeOffRequests, staffTimeOffRequestKeys, withdrawTimeOff } from './timeOffRequestsApi';

const TONE: Record<TimeOffRequestStatus, 'warning' | 'success' | 'danger' | 'neutral'> = {
    pending: 'warning', approved: 'success', declined: 'danger', cancelled: 'neutral', expired: 'neutral',
};

export const requestRange = (request: Pick<TimeOffRequest, 'from' | 'to'>) =>
    request.from === request.to ? dmy(request.from) : `${dmy(request.from)} – ${dmy(request.to)}`;

/**
 * «Попросить выходной» on «Мой график» (schedule step 9, the website's StaffTimeOffRequests): the dates and a comment, then «Мои
 * просьбы» with the owner's answer; a pending request can be withdrawn. Hidden while the server has no such feature (503).
 */
export default function StaffTimeOffRequestsSection({ staffId }: { staffId: string }) {
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const list = useQuery({
        queryKey: staffTimeOffRequestKeys.list(staffId),
        queryFn: () => fetchMyTimeOffRequests(staffId),
        retry: false,
    });
    const [open, setOpen] = useState(false);
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [comment, setComment] = useState('');
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const today = list.data?.today ?? '';
    const refresh = () => queryClient.invalidateQueries({ queryKey: staffTimeOffRequestKeys.list(staffId) });

    const ask = useMutation({
        mutationFn: () => askTimeOff(staffId, { from, to, comment: comment.trim() || null }),
        onSuccess: () => {
            setNotice(t('timeOffRequests.sent', { range: requestRange({ from, to }) }));
            setOpen(false); setComment('');
            void refresh();
        },
        onError: (cause) => setError(staffErrorMessage(cause, t('timeOffRequests.error'), t)),
    });
    const withdraw = useMutation({
        mutationFn: (requestId: string) => withdrawTimeOff(staffId, requestId),
        onSuccess: () => setNotice(t('timeOffRequests.withdrawn')),
        onError: (cause) => setError(staffErrorMessage(cause, t('timeOffRequests.error'), t)),
        onSettled: () => void refresh(),
    });
    const busy = ask.isPending || withdraw.isPending;

    if (list.data === null) return null;
    if (list.isError) {
        return <FeedbackBanner variant="warning" compact message={t('timeOffRequests.loadError')}
            action={<Button title={t('timeOffRequests.retry')} size="sm" variant="outline" onPress={() => void list.refetch()} />} />;
    }
    if (!list.data) return null;

    const submit = () => {
        setError(''); setNotice('');
        const problem = timeOffRequestProblem({ from, to, comment }, today);
        if (problem) { setError(t(`timeOffRequests.invalid.${problem}` as MobileI18nKey)); return; }
        ask.mutate();
    };

    return (
        <Section title={t('timeOffRequests.ask')} caption={t('timeOffRequests.askHint')} testID="staff-time-off-requests">
            {open ? (
                <View style={ui.card} testID="time-off-ask-form">
                    <DateStepper label={t('timeOffRequests.from')} value={from} min={today} today={today} disabled={busy}
                        onChange={(value) => { setFrom(value); if (to < value) setTo(value); setError(''); }} />
                    <DateStepper label={t('timeOffRequests.to')} value={to} min={from} today={today} disabled={busy}
                        onChange={(value) => { setTo(value); setError(''); }} />
                    <FormField label={t('timeOffRequests.comment')} placeholder={t('timeOffRequests.commentPlaceholder')} value={comment}
                        maxLength={TIME_OFF_REQUEST_TEXT_MAX} editable={!busy} onChangeText={setComment} testID="time-off-comment" />
                    <Button title={t('timeOffRequests.send')} onPress={submit} loading={ask.isPending} disabled={busy} fullWidth testID="time-off-send" />
                    <Button title={t('timeOffRequests.cancelForm')} variant="ghost" onPress={() => { setOpen(false); setError(''); }} disabled={busy} fullWidth />
                </View>
            ) : (
                <Button title={t('timeOffRequests.ask')} variant="outline" fullWidth testID="time-off-ask"
                    onPress={() => { setOpen(true); setFrom(today); setTo(today); setError(''); setNotice(''); }} />
            )}
            {error ? <FeedbackBanner variant="danger" compact message={error} /> : null}
            {notice ? <FeedbackBanner variant="success" compact message={notice} onClose={() => setNotice('')} /> : null}
            {list.data.items.length ? (
                <View style={ui.card} testID="time-off-my-requests">
                    <Text style={ui.label}>{t('timeOffRequests.mine')}</Text>
                    {list.data.items.map((request) => (
                        <View key={request.id} style={styles.row} testID={`time-off-request-${request.id}`}>
                            <View style={styles.text}>
                                <Text style={ui.strong}>{requestRange(request)}</Text>
                                {request.comment ? <Text style={ui.muted}>{request.comment}</Text> : null}
                                {request.note ? <Text style={ui.muted}>{t('timeOffRequests.ownerNote', { note: request.note })}</Text> : null}
                                <StatusPill label={t(`timeOffRequests.status.${request.status}` as MobileI18nKey)} tone={TONE[request.status]} />
                            </View>
                            {request.status === 'pending' ? (
                                <Button title={t('timeOffRequests.withdraw')} size="sm" variant="outline" disabled={busy}
                                    onPress={() => { setError(''); setNotice(''); withdraw.mutate(request.id); }} testID={`time-off-withdraw-${request.id}`} />
                            ) : null}
                        </View>
                    ))}
                </View>
            ) : null}
        </Section>
    );
}

const styles = StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs },
    text: { flex: 1, minWidth: 0, gap: space.xxs, alignItems: 'flex-start' },
});
