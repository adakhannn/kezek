import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import ActionBar from '../../components/ui/ActionBar';
import Avatar from '../../components/ui/Avatar';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import { ListGroup } from '../../components/ui/ListRow';
import PhoneField from '../../components/ui/PhoneField';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { SkeletonCard, SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { space, typeScale } from '../../constants/theme';
import { useAudience } from '../../contexts/AudienceContext';
import { useAuth } from '../../hooks/useAuth';
import { useNow } from '../../hooks/useNow';
import { useLanguage, type Translate } from '../../i18n';
import { getApiErrorCode } from '../../lib/errors';
import type { RootStackParamList } from '../../navigation/types';
import { shortAddress } from '../../utils/address';
import { formatTime } from '../../utils/format';
import { formatStaffName, getServiceName } from '../../utils/i18n';
import { BookingOptionRow } from '../booking/BookingStepLayout';
import { useClientPhone } from '../booking/useClientPhone';
import { businessAudienceView } from '../business/businessPageModel';
import { useBusinessPageData } from '../business/useBusinessPageData';
import {
    confirmationLine,
    delayText,
    fetchQueueAvailability,
    fetchQueuePreview,
    isFreeNow,
    joinQueue,
    MAX_QUEUE_SERVICES,
    MY_QUEUE_ROOT,
    needsAdministrator,
    optionLine,
    ownBookingText,
    queueAvailabilityKey,
    queueBranches,
    refusalText,
    suggestsBooking,
    tooFarDetails,
    type QueueOption,
} from './clientQueueApi';
import { readQueueLocation, type QueueLocationResult } from './queueLocation';
import { queueErrorMessage } from './queueApi';

type Navigation = NativeStackNavigationProp<RootStackParamList>;
const ANY = 'any';

export type JoinProblem = { message: string; admin: boolean; booking: boolean; alreadyQueued: boolean };

/** Why the position could not be read, in words (null: there is one). */
export function locationProblem(result: QueueLocationResult, t: Translate): JoinProblem | null {
    if (result.status === 'ok') return null;
    const key = result.status === 'denied' ? 'queue.client.location.denied'
        : result.status === 'services_off' ? 'queue.client.location.servicesOff' : 'queue.client.location.unavailable';
    return { message: t(key), admin: true, booking: false, alreadyQueued: false };
}

/** A refused join in words: the server's message (in the app language), the distance of «too far». */
export function joinProblem(error: unknown, t: Translate): JoinProblem {
    const code = getApiErrorCode(error) ?? null;
    const far = tooFarDetails(error);
    const message = far
        ? t('queue.client.tooFar', { distance: String(far.distance), radius: String(far.radius) })
        : queueErrorMessage(error, t('queue.client.joinError'), t);
    return {
        message,
        admin: needsAdministrator(code),
        booking: code === 'walk_in_full' || code === 'walk_in_no_time_today' || code === 'walk_in_wait_too_long',
        alreadyQueued: code === 'walk_in_already_queued',
    };
}

/**
 * «Встать в очередь» (docs/WALK_IN_QUEUE.md §11, client): the branch (when several have masters on shift), the
 * services (1–5, like the booking), then the masters of the preview with «Свободен сейчас» / «Примерно в 14:40 ·
 * перед вами N» / why not, «Любой мастер» first; the confirmation line and one button. The position is asked at
 * that moment when the branch needs it, the phone number when the account has none, as in a booking by time. The
 * client also sees what else to weigh: their own booking later today and the first exact time. Success opens the ticket.
 */
export default function QueueJoinScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'QueueJoin'>>();
    const navigation = useNavigation<Navigation>();
    const queryClient = useQueryClient();
    const { t, locale } = useLanguage();
    const { audience } = useAudience();
    const { now } = useNow(30_000);
    const { user } = useAuth();
    const clientPhone = useClientPhone(user?.id ?? null);
    const page = useBusinessPageData(params.slug);
    const bizId = page.data?.business.id;
    const timezone = page.data?.business.tz ?? null;
    const availability = useQuery({
        queryKey: queueAvailabilityKey(bizId ?? ''),
        queryFn: () => fetchQueueAvailability(bizId!),
        enabled: !!bizId,
        retry: false,
    });
    const branches = useMemo(() => queueBranches(availability.data), [availability.data]);
    const [chosenBranch, setChosenBranch] = useState<string | null>(params.branchId ?? null);
    const branch = branches.find((item) => item.branch_id === chosenBranch) ?? (branches.length === 1 ? branches[0] : null);
    const branchId = branch?.branch_id ?? null;
    const [serviceIds, setServiceIds] = useState<string[]>([]);
    const [master, setMaster] = useState<string>(ANY);
    const [problem, setProblem] = useState<JoinProblem | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const services = useMemo(() => {
        if (!page.data || !branchId) return [];
        const view = businessAudienceView(page.data.business, page.data.services, audience);
        return view.services.filter((service) => service.branch_id === branchId);
    }, [page.data, branchId, audience]);
    const chosenServices = serviceIds.filter((id) => services.some((service) => service.id === id));

    const anyPreview = useQuery({
        queryKey: ['queue-preview', branchId, ANY, chosenServices],
        queryFn: () => fetchQueuePreview(branchId!, null, chosenServices),
        enabled: !!branchId && chosenServices.length > 0,
        retry: false,
    });
    const staffPreview = useQuery({
        queryKey: ['queue-preview', branchId, master, chosenServices],
        queryFn: () => fetchQueuePreview(branchId!, master, chosenServices),
        enabled: !!branchId && chosenServices.length > 0 && master !== ANY,
        retry: false,
    });

    const staffName = (staffId: string | null | undefined): string | null => {
        const person = page.data?.staff.find((item) => item.id === staffId);
        return person ? formatStaffName(person.full_name, locale) : null;
    };
    const options = anyPreview.data?.options ?? [];
    const selected: QueueOption | null = master === ANY
        ? anyPreview.data ?? null
        : staffPreview.data ?? options.find((option) => option.staff_id === master) ?? null;
    // «Any master» refused before looking at masters (blocked, daily limit, already queued, off): one message.
    const wholeRefusal = anyPreview.data && !anyPreview.data.available && options.length === 0 ? anyPreview.data : null;

    const openBooking = (staffId?: string | null) => navigation.navigate('Booking', {
        slug: params.slug,
        previewName: page.data?.business.name,
        branch: branchId ?? undefined,
        staff: staffId ?? undefined,
        service: chosenServices.length > 0 ? chosenServices : undefined,
    });
    const openTicket = () => navigation.replace('MyQueue', {});

    const toggleService = (id: string) => {
        setProblem(null);
        setServiceIds((current) => current.includes(id)
            ? current.filter((item) => item !== id)
            : current.length >= MAX_QUEUE_SERVICES ? current : [...current, id]);
    };

    const submit = async () => {
        if (!branch || !selected?.available || submitting) return;
        setProblem(null);
        const phone = clientPhone.read();
        if (phone === null) return;
        setSubmitting(true);
        try {
            let position = null;
            if (branch.needs_location) {
                const result = await readQueueLocation();
                const refused = locationProblem(result, t);
                if (refused || result.status !== 'ok') {
                    setProblem(refused);
                    return;
                }
                position = result.position;
            }
            const entry = await joinQueue({ branch_id: branch.branch_id, staff_id: master === ANY ? null : master, service_ids: chosenServices }, position, phone);
            await queryClient.invalidateQueries({ queryKey: [MY_QUEUE_ROOT] });
            navigation.replace('MyQueue', { entryId: entry.id });
        } catch (error) {
            if (getApiErrorCode(error) === 'client_phone_required') {
                clientPhone.ask();
                return;
            }
            setProblem(joinProblem(error, t));
            void anyPreview.refetch();
            if (master !== ANY) void staffPreview.refetch();
        } finally {
            setSubmitting(false);
        }
    };

    if (page.isLoading || (bizId && availability.isLoading)) {
        return (
            <Screen testID="queue-join-loading">
                <SkeletonCard lines={2} />
                <SkeletonList rows={3} avatar={false} />
            </Screen>
        );
    }
    if (page.isError || availability.isError) {
        return (
            <Screen>
                <ErrorState
                    title={t('queue.client.loadError')}
                    onRetry={() => { void page.refetch(); void availability.refetch(); }}
                    testID="queue-join-error"
                />
            </Screen>
        );
    }
    if (!page.data || branches.length === 0) {
        return (
            <Screen>
                <EmptyState
                    icon="people-outline"
                    title={t('queue.client.unavailable.title')}
                    message={t('queue.client.unavailable.message')}
                    action={page.data ? <Button title={t('queue.client.book')} onPress={() => openBooking()} variant="outline" fullWidth /> : undefined}
                />
            </Screen>
        );
    }

    const canJoin = !!branch && !!selected?.available && !wholeRefusal;
    const ownBooking = anyPreview.data?.own_booking ?? null;
    // An exact time is a choice whenever the queue does not take the client at once.
    const exactTime = selected?.available && selected.online_start && !isFreeNow(selected, now) ? formatTime(selected.online_start, timezone) : null;
    const delay = selected?.available ? delayText(selected, t) : null;
    const masterName = master === ANY ? staffName(anyPreview.data?.staff_id) : staffName(master);

    return (
        <Screen
            testID="queue-join"
            footer={(
                <ActionBar
                    primary={{
                        title: t('queue.client.join'),
                        onPress: () => void submit(),
                        loading: submitting,
                        disabled: !canJoin || submitting,
                        testID: 'queue-join-submit',
                    }}
                />
            )}
        >
            <Text style={styles.context} numberOfLines={2}>{page.data.business.name}</Text>

            {branches.length > 1 ? (
                <Section title={t('queue.branch')}>
                    <ListGroup>
                        {branches.map((item) => {
                            const info = page.data!.branches.find((row) => row.id === item.branch_id);
                            return (
                                <BookingOptionRow
                                    key={item.branch_id}
                                    title={info ? formatStaffName(info.name, locale) : t('queue.branch')}
                                    subtitle={shortAddress(info?.address)}
                                    selected={branchId === item.branch_id}
                                    onPress={() => { setChosenBranch(item.branch_id); setServiceIds([]); setMaster(ANY); setProblem(null); }}
                                    testID={`queue-join-branch-${item.branch_id}`}
                                />
                            );
                        })}
                    </ListGroup>
                </Section>
            ) : null}

            {branch ? (
                <Section title={t('queue.addSheet.services')} caption={t('queue.addSheet.servicesHint')}>
                    {services.length === 0 ? (
                        <EmptyState
                            compact
                            icon="cut-outline"
                            title={t('queue.client.noServices')}
                            action={<Button title={t('queue.client.book')} onPress={() => openBooking()} variant="outline" size="sm" />}
                        />
                    ) : (
                        <ListGroup>
                            {services.map((service) => (
                                <BookingOptionRow
                                    key={service.id}
                                    multiple
                                    title={getServiceName(service, locale)}
                                    valueHint={t('booking.duration.minutes', { minutes: service.duration_min })}
                                    selected={chosenServices.includes(service.id)}
                                    onPress={() => toggleService(service.id)}
                                    testID={`queue-join-service-${service.id}`}
                                />
                            ))}
                        </ListGroup>
                    )}
                </Section>
            ) : null}

            {branch && chosenServices.length > 0 ? (
                <Section title={t('queue.addSheet.master')}>
                    {anyPreview.isLoading ? <SkeletonList rows={3} avatar /> : anyPreview.isError ? (
                        <ErrorState compact title={t('queue.client.previewError')} onRetry={() => void anyPreview.refetch()} testID="queue-join-preview-error" />
                    ) : wholeRefusal ? (
                        <RefusalBanner
                            message={refusalText(wholeRefusal.reason, t)}
                            admin={wholeRefusal.reason === 'blocked'}
                            onOpenTicket={wholeRefusal.reason === 'already_queued' ? openTicket : undefined}
                            onBook={suggestsBooking(wholeRefusal.reason) || wholeRefusal.reason === 'no_staff_available' ? () => openBooking() : undefined}
                        />
                    ) : (
                        <ListGroup>
                            {anyPreview.data ? (
                                <BookingOptionRow
                                    title={t('queue.addSheet.anyMaster')}
                                    subtitle={optionLine(anyPreview.data, t, timezone, now)}
                                    selected={master === ANY}
                                    onPress={() => { setMaster(ANY); setProblem(null); }}
                                    testID="queue-join-master-any"
                                />
                            ) : null}
                            {options.map((option) => {
                                const name = staffName(option.staff_id) ?? t('queue.client.master');
                                const person = page.data!.staff.find((item) => item.id === option.staff_id);
                                return (
                                    <BookingOptionRow
                                        key={option.staff_id!}
                                        leading={<Avatar name={name} uri={person?.avatar_url} size={40} />}
                                        title={name}
                                        subtitle={optionLine(option, t, timezone, now)}
                                        selected={master === option.staff_id}
                                        onPress={() => { setMaster(option.staff_id!); setProblem(null); }}
                                        testID={`queue-join-master-${option.staff_id}`}
                                    />
                                );
                            })}
                        </ListGroup>
                    )}
                </Section>
            ) : null}

            {selected && !wholeRefusal && chosenServices.length > 0 ? (
                selected.available ? (
                    <Card variant="plain" padding="md" style={styles.confirm} testID="queue-join-confirm">
                        <Text style={styles.confirmText} accessibilityLiveRegion="polite">
                            {confirmationLine(selected, masterName, t, timezone, now)}
                        </Text>
                        {delay ? <Text style={styles.confirmHint}>{delay}</Text> : null}
                        {branch?.needs_location ? <Text style={styles.confirmHint}>{t('queue.client.location.explain')}</Text> : null}
                        {exactTime ? (
                            <View style={styles.exact} testID="queue-join-exact-time">
                                <Text style={styles.confirmHint}>{t('queue.client.exactTime', { time: exactTime })}</Text>
                                <Button title={t('queue.client.book')} onPress={() => openBooking(master === ANY ? null : master)} variant="outline" size="sm" testID="queue-join-exact-time-book" />
                            </View>
                        ) : null}
                    </Card>
                ) : (
                    <RefusalBanner
                        message={refusalText(selected.reason, t)}
                        admin={selected.reason === 'blocked'}
                        onOpenTicket={selected.reason === 'already_queued' ? openTicket : undefined}
                        onBook={suggestsBooking(selected.reason) ? () => openBooking(master === ANY ? null : master) : undefined}
                    />
                )
            ) : null}

            {canJoin && ownBooking ? (
                <View testID="queue-join-own-booking">
                    <FeedbackBanner variant="info" compact message={ownBookingText(ownBooking, t, timezone)} />
                </View>
            ) : null}
            {canJoin && clientPhone.field ? (
                <PhoneField
                    ref={clientPhone.input}
                    label={t('booking.review.phone')}
                    value={clientPhone.field.value}
                    onChangeText={clientPhone.field.onChange}
                    error={clientPhone.field.error ?? undefined}
                    hint={t('booking.review.phoneHint')}
                    testID="queue-join-phone"
                />
            ) : null}

            {problem ? (
                <RefusalBanner
                    message={problem.message}
                    admin={problem.admin}
                    variant="danger"
                    onOpenTicket={problem.alreadyQueued ? openTicket : undefined}
                    onBook={problem.booking ? () => openBooking(master === ANY ? null : master) : undefined}
                    testID="queue-join-problem"
                />
            ) : null}
        </Screen>
    );
}

function RefusalBanner({ message, admin, onOpenTicket, onBook, variant = 'warning', testID = 'queue-join-refusal' }: {
    message: string;
    admin: boolean;
    onOpenTicket?: () => void;
    onBook?: () => void;
    variant?: 'warning' | 'danger';
    testID?: string;
}) {
    const { t } = useLanguage();
    const action = onOpenTicket
        ? <Button title={t('queue.client.openTicket')} onPress={onOpenTicket} size="sm" variant="outline" testID={`${testID}-ticket`} />
        : onBook ? <Button title={t('queue.client.book')} onPress={onBook} size="sm" variant="outline" testID={`${testID}-book`} /> : undefined;
    return (
        <View testID={testID} accessibilityLiveRegion="polite">
            <FeedbackBanner
                variant={variant}
                message={admin && !message.includes(t('queue.client.askAdmin')) ? `${message} ${t('queue.client.askAdmin')}` : message}
                action={action}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    context: { ...typeScale.callout, color: colors.text.secondary },
    confirm: { gap: space.sm },
    confirmText: { ...typeScale.bodyStrong, color: colors.text.primary },
    confirmHint: { ...typeScale.caption, color: colors.text.secondary },
    exact: { alignItems: 'flex-start', gap: space.sm },
});
