import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { frequentFirst } from '@shared-client/takeClient';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import Button from '../../components/ui/Button';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Section from '../../components/ui/Section';
import { colors } from '../../constants/colors';
import { typeScale } from '../../constants/theme';
import { useToast } from '../../contexts/ToastContext';
import { useNow } from '../../hooks/useNow';
import { useScreenFocused } from '../../hooks/useScreenFocused';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { formatTime } from '../../utils/format';
import { getServiceName } from '../../utils/i18n';
import { openClientCardOf } from '../manage/clients/bookingClient';
import type { StaffInfo } from '../staff/types';
import type { StaffService } from '../staff/useStaffServices';
import AddToQueueSheet from './AddToQueueSheet';
import { addToQueue, fetchStaffQueue, QUEUE_POLL_MS } from './queueApi';
import QueueStaffCard from './QueueStaffCard';
import { fetchRecentServiceIds } from './recentServices';
import TakeClientSheet from './TakeClientSheet';
import { useQueueActions } from './useQueueActions';
import VisitQrButton from './VisitQrButton';
import { invalidateBookingEverywhere } from '../../lib/bookingQueryKeys';

/** The react-query key of a master's own queue. */
export const staffQueueKey = (staffId: string) => ['staff-queue', staffId] as const;

/**
 * Who is with the master now, on the master's workspace (docs/WALK_IN_QUEUE.md §11, §17). «Принять клиента» is always here: the live queue
 * may be off. While it is on, or somebody is still in it: the current client, the waiting line,
 * «Позвать следующего», the ticket buttons without «Убрать», and «Добавить в очередь» with the master's own
 * services (a name and phone, or «Клиент в зале»). Shown only while the business has the queue on and the master takes it
 * («Принимает живую очередь» in the card), or until the last ticket is served; an
 * unread first answer (an older server, no network) shows nothing rather than a block about a feature that
 * may be off. Polled every 15 s while the workspace is in front and the app is active.
 */
export default function StaffQueueBlock({ staffInfo, financeOff = false, services, servicesLoading, servicesError, onRetryServices }: {
    staffInfo: StaffInfo;
    /** «Финансы» off: the master says «Пришёл» about an own booking by time (docs/BUSINESS_SECTIONS.md). */
    financeOff?: boolean;
    services?: StaffService[];
    servicesLoading?: boolean;
    servicesError?: boolean;
    onRetryServices?: () => void;
}) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const focused = useScreenFocused();
    const { now } = useNow(15_000);
    const [adding, setAdding] = useState(false);
    const [taking, setTaking] = useState(false);
    const [begun, setBegun] = useState<string | null>(null);
    const timezone = staffInfo.business?.tz ?? null;
    const board = useQuery({
        queryKey: staffQueueKey(staffInfo.id),
        queryFn: () => fetchStaffQueue(staffInfo.id),
        refetchInterval: focused ? QUEUE_POLL_MS : false,
        refetchIntervalInBackground: false,
        retry: false,
    });
    // A queue command moves or cancels bookings: the queue and every booking list read again.
    const refresh = () => { void invalidateBookingEverywhere(queryClient); };
    const actions = useQueueActions({ actor: { kind: 'staff', staffId: staffInfo.id, bizId: staffInfo.biz_id }, onChanged: refresh });

    const data = board.data;
    const member = data?.staff[0];
    const queueOn = !!data && data.settings.mode !== 'off' && member?.accepts !== false;
    const recent = useQuery({ queryKey: ['staff-recent-services', staffInfo.id], queryFn: () => fetchRecentServiceIds(staffInfo.id), enabled: taking, staleTime: 10 * 60_000, retry: false });
    if (!data || !member) return null;
    const inUse = queueOn || member.entries.length > 0;
    const options = (list: StaffService[]) => list.map((service) => ({
        key: service.id,
        label: `${getServiceName(service, locale)} · ${service.duration_min} ${t('ops.bookings.min')}`,
    }));
    const shiftWarns = !financeOff && data.settings.shifts && member.shift !== 'open' && member.entries.some((entry) => entry.status === 'serving');

    return (
        <Section title={t(queueOn ? 'queue.title' : 'queue.take.title')} testID="staff-queue">
            {board.error ? (
                <FeedbackBanner
                    variant="warning"
                    message={t('queue.refreshError')}
                    compact
                    action={<Button title={t('cabinet.ui.retry')} onPress={() => void board.refetch()} size="sm" variant="outline" />}
                />
            ) : null}
            <Text style={styles.text}>{t('queue.take.text')}</Text>
            <Button title={t('queue.take.title')} onPress={() => setTaking(true)} fullWidth disabled={actions.pending !== null} testID="staff-take-client" />
            {shiftWarns ? <FeedbackBanner variant="warning" message={t(member.shift === 'closed' ? 'queue.take.shiftClosed' : 'queue.take.noShift')} compact /> : null}
            {inUse ? <QueueStaffCard
                queueOn={queueOn}
                underServing={(entry) => (
                    <>
                        <VisitQrButton staffId={staffInfo.id} entryId={entry.id} openNow={begun === entry.id} keptBy={entry.client_id ? entry.client_name || t('queue.walkInClient') : null} />
                        {!financeOff && member.shift === 'open' ? <Text style={styles.text}>{t('queue.take.toShift')}</Text> : null}
                    </>
                )}
                member={member}
                timezone={timezone}
                callTimeoutMin={data.settings.call_timeout_min}
                now={now}
                shifts={data.settings.shifts}
                showName={false}
                canRemove={false}
                attendance={financeOff ? 'came' : 'none'}
                pending={actions.pending}
                notice={actions.notices[member.staff_id]}
                onNoticeClose={() => actions.clearNotice(member.staff_id)}
                onAction={(entry, action) => void actions.act(entry, action)}
                onCallNext={(next) => void actions.callNext(member.staff_id, next)}
                onSkipAndNext={(entry, next) => void actions.skipAndCallNext(entry, next)}
                onAttend={(booking, attended) => void actions.attend(member.staff_id, booking, attended)}
                // The master opens the card only from their own booking (the step 2 rule; the server checks it too).
                onOpenCard={(entry, key) => {
                    if (entry.staff_id !== staffInfo.id) return;
                    openClientCardOf(navigation, { bizId: staffInfo.biz_id, key }, { tz: timezone, bookingId: entry.booking_id });
                }}
            /> : null}
            {/* Turned off with tickets left: they are served to the end of the day, nobody new joins. */}
            {!queueOn ? null : (
                <Button
                    title={t('queue.add')}
                    onPress={() => setAdding(true)}
                    variant="outline"
                    fullWidth
                    leadingIcon={<Ionicons name="person-add-outline" size={20} color={colors.text.primary} />}
                    testID="staff-queue-add"
                />
            )}
            <TakeClientSheet
                visible={taking}
                staffId={staffInfo.id}
                services={options(frequentFirst(services ?? [], recent.data ?? []))}
                servicesLoading={servicesLoading}
                servicesError={servicesError}
                onRetryServices={onRetryServices}
                timezone={timezone}
                onClose={() => setTaking(false)}
                onBegun={(result) => {
                    setTaking(false);
                    setBegun(result.entry?.id ?? null);
                    actions.took(staffInfo.id, result);
                }}
                onCallFirst={(entryId, called) => {
                    setTaking(false);
                    const first = member.entries.find((entry) => entry.id === entryId);
                    if (called && first) void actions.act(first, 'start');
                    else void actions.callNext(staffInfo.id, { entryId, finishId: member.entries.find((entry) => entry.status === 'serving')?.id ?? null });
                }}
            />
            <AddToQueueSheet
                visible={adding}
                onClose={() => setAdding(false)}
                servicesFor={() => options(services ?? [])}
                servicesLoading={servicesLoading}
                servicesError={servicesError}
                onRetryServices={onRetryServices}
                allowAccount={false}
                onSubmit={({ serviceIds, client }) => addToQueue({
                    actor: { kind: 'staff', staffId: staffInfo.id },
                    body: { service_ids: serviceIds, client_name: client.client_name, client_phone: client.client_phone },
                })}
                onAdded={(entry) => {
                    showToast(t('queue.added', { time: formatTime(entry.eta_start ?? entry.start_at, timezone) }), 'success');
                    refresh();
                }}
            />
        </Section>
    );
}

const styles = StyleSheet.create({
    text: { ...typeScale.caption, color: colors.text.secondary },
});
