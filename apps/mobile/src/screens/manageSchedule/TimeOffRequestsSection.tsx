import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NO_SCHEDULE_CONFLICTS, type ScheduleConflicts } from '@shared-client/scheduleConflicts';
import type { TimeOffRequest } from '@shared-client/timeOffRequests';

import { refreshBookingsToDecide } from '../../components/bookingsToDecide';
import Button from '../../components/ui/Button';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import FormField from '../../components/ui/FormField';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useLanguage } from '../../i18n';
import { decideTimeOffRequest, fetchTimeOffRequests } from '../manageStaff/api';
import { staffErrorMessage } from '../manageStaff/errors';
import { staffQueryKeys } from '../manageStaff/queryKeys';
import ScheduleConflictList, { scheduleConflictsOf } from '../manageStaff/ScheduleConflictList';
import { ui } from '../manageStaff/ui';
import { requestRange } from '../staffSchedule/StaffTimeOffRequestsSection';

export const timeOffRequestsKey = (bizId: string) => [...staffQueryKeys.business(bizId), 'timeOffRequests'] as const;

type Problem = { id: string; message: string; conflicts: ScheduleConflicts };

const isOccupied = (error: unknown) => (error as { details?: { error?: string } } | null)?.details?.error === 'day_off_occupied';

/**
 * «Просьбы о выходном» in «График» (schedule step 9, the website's TimeOffRequestsPanel), under «Нужно решить»: the master, the dates,
 * the comment, «Согласовать» and «Отклонить». An approval is the same absence as «Не работает» on the day card: bookings in the way
 * are listed with «Закрыть и решить позже»; the day-off group rule asks «Назначить сверх правила». Hidden when nothing waits.
 */
export default function TimeOffRequestsSection({ bizId, timezone, onApproved, onNotice }: {
    bizId: string;
    timezone?: string | null;
    onApproved: () => void;
    onNotice: (message: string) => void;
}) {
    const { t } = useLanguage();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const list = useQuery({ queryKey: timeOffRequestsKey(bizId), queryFn: () => fetchTimeOffRequests(bizId), retry: false });
    const [busy, setBusy] = useState<string | null>(null);
    const [declining, setDeclining] = useState<string | null>(null);
    const [note, setNote] = useState('');
    const [problem, setProblem] = useState<Problem | null>(null);

    const approve = async (request: TimeOffRequest, closeWithBookings = false) => {
        const send = (confirmOverRule: boolean) => decideTimeOffRequest(bizId, request.id, {
            decision: 'approve', ...(closeWithBookings ? { closeWithBookings: true } : {}), ...(confirmOverRule ? { confirmOverRule: true } : {}),
        });
        let left: number;
        try {
            left = await send(false);
        } catch (error) {
            if (!isOccupied(error)) throw error;
            const accepted = await confirm({
                title: t('manageStaff.scheduleForm.overRuleConfirm'),
                message: staffErrorMessage(error, t('timeOffRequests.error'), t),
                confirmLabel: t('manageStaff.scheduleForm.overRuleConfirm'),
                cancelLabel: t('manageStaff.common.cancel'),
            });
            if (!accepted) return null;
            left = await send(true);
        }
        refreshBookingsToDecide(queryClient);
        onApproved();
        return left;
    };

    const decide = async (request: TimeOffRequest, yes: boolean, closeWithBookings = false) => {
        setBusy(request.id);
        if (!closeWithBookings) setProblem(null);
        const name = request.staffName ?? '';
        try {
            if (yes) {
                const left = await approve(request, closeWithBookings);
                if (left === null) return;
                onNotice(left ? t('timeOffRequests.approvedLater', { name, count: left }) : t('timeOffRequests.approved', { name, range: requestRange(request) }));
            } else {
                await decideTimeOffRequest(bizId, request.id, { decision: 'decline', ...(note.trim() ? { note: note.trim() } : {}) });
                onNotice(t('timeOffRequests.declined', { name }));
            }
            setProblem(null); setDeclining(null); setNote('');
        } catch (error) {
            setProblem({ id: request.id, message: staffErrorMessage(error, t('timeOffRequests.error'), t), conflicts: scheduleConflictsOf(error) });
        } finally {
            setBusy(null);
            void list.refetch();
        }
    };

    if (list.isError) {
        return <FeedbackBanner variant="warning" compact message={t('timeOffRequests.loadError')}
            action={<Button title={t('timeOffRequests.retry')} size="sm" variant="outline" onPress={() => void list.refetch()} />} />;
    }
    const items = list.data?.items ?? [];
    if (!items.length) return null;

    return (
        <View style={styles.block} testID="time-off-requests">
            <Text style={styles.title}>{`${t('timeOffRequests.title')} (${items.length})`}</Text>
            <Text style={ui.muted}>{t('timeOffRequests.hint')}</Text>
            {items.map((request) => {
                const working = busy === request.id;
                const mine = problem?.id === request.id ? problem : null;
                return (
                    <View key={request.id} style={styles.item} testID={`time-off-request-${request.id}`}>
                        <Text style={ui.strong}>{request.staffName}</Text>
                        <Text style={ui.text}>{requestRange(request)}</Text>
                        {request.comment ? <Text style={ui.muted}>{request.comment}</Text> : null}
                        {declining === request.id ? (
                            <>
                                <FormField label={t('timeOffRequests.declineNote')} value={note} maxLength={240} editable={!working} onChangeText={setNote} />
                                <View style={ui.wrap}>
                                    <Button title={t('timeOffRequests.declineConfirm')} size="sm" variant="outline" loading={working} disabled={working}
                                        onPress={() => void decide(request, false)} testID={`time-off-decline-confirm-${request.id}`} />
                                    <Button title={t('timeOffRequests.cancelForm')} size="sm" variant="ghost" disabled={working}
                                        onPress={() => { setDeclining(null); setNote(''); }} />
                                </View>
                            </>
                        ) : (
                            <View style={ui.wrap}>
                                <Button title={t('timeOffRequests.approve')} size="sm" loading={working} disabled={busy !== null}
                                    onPress={() => void decide(request, true)} testID={`time-off-approve-${request.id}`} />
                                <Button title={t('timeOffRequests.decline')} size="sm" variant="outline" disabled={busy !== null}
                                    onPress={() => { setDeclining(request.id); setNote(''); setProblem(null); }} testID={`time-off-decline-${request.id}`} />
                            </View>
                        )}
                        {mine ? (
                            <FeedbackBanner variant="danger" compact message={mine.conflicts.total ? t('manageStaff.scheduleForm.closeLaterTitle') : mine.message} />
                        ) : null}
                        <ScheduleConflictList bizId={bizId} conflicts={mine?.conflicts ?? NO_SCHEDULE_CONFLICTS} timezone={timezone} busy={working}
                            onCloseLater={() => void decide(request, true, true)} />
                    </View>
                );
            })}
        </View>
    );
}

const styles = StyleSheet.create({
    block: { gap: space.sm, padding: space.lg, borderRadius: radii.lg, backgroundColor: colors.tone.warning.bg, borderWidth: 1, borderColor: colors.tone.warning.border },
    title: { ...typeScale.headline, color: colors.text.primary },
    item: { gap: space.xs, padding: space.md, borderRadius: radii.md, backgroundColor: colors.surface.card },
});
