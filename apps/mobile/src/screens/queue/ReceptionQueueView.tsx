import { useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { filterServicesForStaff } from '@core-domain/schedule';

import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { useToast } from '../../contexts/ToastContext';
import { useNow } from '../../hooks/useNow';
import { useLanguage } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { formatTime } from '../../utils/format';
import { getServiceName } from '../../utils/i18n';
import { fetchServiceStaffMap, type BookingOptions } from '../manage/bookings/bookingsData';
import { staffPickerLabel } from '../manage/bookings/staffNames';
import { openClientCardOf } from '../manage/clients/bookingClient';
import AddToQueueSheet, { ANY_MASTER, type SheetOption } from './AddToQueueSheet';
import { addToQueue, queueVisible, type QueueBoard } from './queueApi';
import QueueStaffCard from './QueueStaffCard';
import { useQueueActions } from './useQueueActions';
import { invalidateBookingEverywhere } from '../../lib/bookingQueryKeys';

/** The react-query key of a branch's reception board. */
export const receptionQueueKey = (branchId: string) => ['reception-queue', branchId] as const;

/**
 * «Живая очередь» of the reception (the website's QuickDesk queue section, docs/WALK_IN_QUEUE.md §11): per
 * master of the branch the shift, the bookings by time around the queue, the current client and the waiting line with their
 * buttons, «Позвать следующего», and «Добавить в очередь» (a master or «Любой мастер», the master's services, the client).
 */
export default function ReceptionQueueView({
    bizId,
    timezone,
    options,
    staffNotes,
    branchId,
    onBranchChange,
    board,
}: {
    bizId: string;
    timezone: string;
    options: BookingOptions;
    staffNotes: ReadonlyMap<string, string>;
    branchId: string;
    onBranchChange: (branchId: string) => void;
    board: UseQueryResult<QueueBoard>;
}) {
    const { t, locale } = useLanguage();
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { now } = useNow(15_000);
    const [adding, setAdding] = useState(false);
    // A command moves, shortens or cancels the ticket's booking: the calendar and the list read again too.
    const refresh = () => { void invalidateBookingEverywhere(queryClient); };
    const actions = useQueueActions({ actor: { kind: 'reception' }, onChanged: refresh });
    const openCard = (key: string, bookingId?: string) => openClientCardOf(navigation, { bizId, key }, { tz: timezone, bookingId });

    const staffIds = useMemo(() => options.staff.map((member) => member.id), [options.staff]);
    const serviceStaff = useQuery({
        queryKey: ['manage-service-staff', bizId, staffIds],
        queryFn: () => fetchServiceStaffMap(staffIds),
        enabled: adding,
    });

    const data = board.data;
    const queueOn = !!data && data.settings.mode !== 'off';
    // Switched off with people waiting: only their masters are left, and they are served to the end.
    const staff = (data?.staff ?? []).filter((member) => queueOn || member.entries.length > 0);
    const working = staff.filter((member) => member.working_today && member.accepts !== false);
    const masters: SheetOption[] = working.map((member) => {
        const option = options.staff.find((row) => row.id === member.staff_id);
        return { key: member.staff_id, label: option ? staffPickerLabel(option, staffNotes) : member.name };
    });

    // The services of the branch the master performs (FE-08: none while the map is unknown).
    const servicesFor = (masterKey: string | null): SheetOption[] => {
        if (serviceStaff.data === undefined || !masterKey) return [];
        const workingIds = new Set(working.map((member) => member.staff_id));
        const map = serviceStaff.data && masterKey === ANY_MASTER
            ? new Map([...serviceStaff.data].map(([serviceId, ids]) => [serviceId, new Set([...ids].filter((id) => workingIds.has(id)))]))
            : serviceStaff.data;
        const home = options.staff.find((row) => row.id === masterKey)?.branch_id;
        return filterServicesForStaff({
            services: options.services,
            targetBranchId: branchId,
            staffId: masterKey,
            serviceToStaffMap: map,
            isTemporaryTransfer: masterKey !== ANY_MASTER && !!home && home !== branchId,
        }).map((service) => ({ key: service.id, label: `${getServiceName(service, locale)} · ${service.duration_min} ${t('ops.bookings.min')}` }));
    };

    const branchPicker = options.branches.length > 1 ? (
        <ChipGroup
            options={options.branches.map((branch) => ({ key: branch.id, label: branch.name }))}
            value={branchId || null}
            onChange={onBranchChange}
            accessibilityLabel={t('queue.branch')}
            testID="queue-branch"
        />
    ) : null;

    let body;
    if (!data && board.isLoading) {
        body = <SkeletonList rows={3} avatar={false} />;
    } else if (!data) {
        body = <ErrorState title={t('queue.loadError')} onRetry={() => void board.refetch()} testID="queue-load-error" />;
    } else if (!queueVisible(data)) {
        body = <EmptyState icon="people-outline" title={t('queue.off.title')} message={t('queue.off.message')} />;
    } else if (staff.length === 0) {
        body = <EmptyState icon="people-outline" title={t('queue.noStaff.title')} message={t('queue.noStaff.message')} />;
    } else {
        body = (
            <>
                {board.error ? (
                    <FeedbackBanner
                        variant="warning"
                        message={t('queue.refreshError')}
                        compact
                        action={<Button title={t('cabinet.ui.retry')} onPress={() => void board.refetch()} size="sm" variant="outline" />}
                    />
                ) : null}
                {queueOn ? null : <FeedbackBanner variant="info" message={t('queue.offWithTickets')} compact />}
                {staff.every((member) => member.entries.length === 0) ? (
                    <EmptyState compact icon="people-outline" title={t('queue.empty.title')} message={t('queue.empty.message')} />
                ) : null}
                {staff.map((member) => (
                    <QueueStaffCard
                        key={member.staff_id}
                        member={member}
                        timezone={timezone}
                        callTimeoutMin={data.settings.call_timeout_min}
                        now={now}
                        shifts={data.settings.shifts}
                        showName
                        canRemove
                        attendance="both"
                        pending={actions.pending}
                        notice={actions.notices[member.staff_id]}
                        onNoticeClose={() => actions.clearNotice(member.staff_id)}
                        onAction={(entry, action) => void actions.act(entry, action)}
                        onCallNext={(next) => void actions.callNext(member.staff_id, next)}
                        onSkipAndNext={(entry, next) => void actions.skipAndCallNext(entry, next)}
                        onAttend={(booking, attended) => void actions.attend(member.staff_id, booking, attended)}
                        onOpenCard={(entry, key) => openCard(key, entry.booking_id)}
                    />
                ))}
            </>
        );
    }

    return (
        <Screen refreshing={board.isRefetching && !board.isLoading} onRefresh={async () => { await board.refetch(); }} testID="reception-queue">
            <Section title={t('queue.title')}>
                {branchPicker}
                {queueOn && working.length > 0 ? (
                    <Button
                        title={t('queue.add')}
                        onPress={() => setAdding(true)}
                        fullWidth
                        leadingIcon={<Ionicons name="person-add-outline" size={20} color={colors.accent.onFill} />}
                        testID="queue-add"
                    />
                ) : null}
            </Section>
            {body}
            {actions.sheet}
            <AddToQueueSheet
                visible={adding}
                onClose={() => setAdding(false)}
                masters={masters}
                servicesFor={servicesFor}
                servicesLoading={serviceStaff.isLoading}
                servicesError={!!serviceStaff.error}
                onRetryServices={() => void serviceStaff.refetch()}
                allowAccount
                bizId={bizId}
                timezone={timezone}
                onOpenCard={(key) => openCard(key)}
                onSubmit={({ staffId, serviceIds, client }) => addToQueue({
                    actor: { kind: 'reception' },
                    body: { branch_id: branchId, staff_id: staffId, service_ids: serviceIds, ...client },
                })}
                onAdded={(entry) => {
                    showToast(t('queue.added', { time: formatTime(entry.eta_start ?? entry.start_at, timezone) }), 'success');
                    refresh();
                }}
            />
        </Screen>
    );
}
