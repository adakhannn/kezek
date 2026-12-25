import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { addMinutes } from 'date-fns';
import { filterSlotsByContext, resolveScheduleContext } from '@core-domain/schedule';
import { AVAILABILITY_LOOKAHEAD_DAYS, emptyDay } from '@shared-client/availability';
import { closedDayText } from '@shared-client/branchClosures';
import { formatTimeSlot } from '@shared-client/formatters';

import SegmentedTabs from '../../../components/SegmentedTabs';
import ActionBar from '../../../components/ui/ActionBar';
import Button from '../../../components/ui/Button';
import ChipGroup from '../../../components/ui/ChipGroup';
import { DateNavigator } from '../../../components/ui/DateTimeFields';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import PhoneField from '../../../components/ui/PhoneField';
import Input from '../../../components/ui/Input';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import Section from '../../../components/ui/Section';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import SlotGrid, { type SlotGridGroup } from '../../../components/ui/SlotGrid';
import { colors } from '../../../constants/colors';
import { space } from '../../../constants/theme';
import { useToast } from '../../../contexts/ToastContext';
import { useLanguage } from '../../../i18n';
import type { RootStackParamList } from '../../../navigation/types';
import { getErrorMessage } from '../../../lib/errors';
import { getServiceName } from '../../../utils/i18n';
import { dayName, formatBookingPrice } from '../../booking/bookingFormat';
import { groupSlotsByPartOfDay } from '../../booking/BookingStep5Time';
import { useDayCounts } from '../../booking/useDayCounts';
import { todayInTz } from '../opsKit/dates';
import { Field, LoadError, ui } from '../opsKit/ui';
import { useBusinessSections } from '../sections/useBusinessSections';
import SellPackageModal from '../visitPackages/SellPackageModal';
import { lookupClients, type LookupClient } from '../clients/clientMerge';
import { clientCardRef } from '../clients/clientsData';
import LookupResultRow from '../clients/LookupResultRow';
import {
    fetchFreeSlots,
    fetchServiceStaffMap,
    fetchWorkLocations,
    type BookingOptions,
} from './bookingsData';
import {
    canSubmitClient,
    createInternalBooking,
    internalBookingInput,
    quickDeskClientPayload,
    servicesForMaster,
    staffWorkingInBranch,
    targetBranchFor,
    temporaryTransfersFor,
    type ClientMode,
} from './quickDesk';
import { staffPickerLabel } from './staffNames';
import { invalidateBookingEverywhere } from '../../../lib/bookingQueryKeys';
import { usePlanFeatureGate } from '../billing/planErrors';

const SEARCH_DELAY_MS = 500;

/** A day without free time: why, and the nearest day that has some. Without the day counts only the fact is said. */
function EmptyDayNotice({ branchId, serviceId, staffId, day, today, onDay }: {
    branchId: string;
    serviceId: string;
    staffId: string;
    day: string;
    today: string;
    onDay: (day: string) => void;
}) {
    const { t, locale } = useLanguage();
    const { counts } = useDayCounts({ branchId, serviceIds: [serviceId], staffId, from: today, days: AVAILABILITY_LOOKAHEAD_DAYS });
    const { reason, nearest } = emptyDay(counts, day);
    const closure = counts?.get(day)?.closure;
    return (
        <View style={styles.emptyDay}>
            <Text style={ui.muted} accessibilityLiveRegion="polite" testID="desk-no-time">
                {closure ? closedDayText(closure, day, today, locale, t) : t(reason ? `ops.desk.empty.${reason}` : 'ops.desk.errors.noSlots')}
            </Text>
            {nearest ? (
                <Button title={t('booking.time.nearest', { day: dayName(nearest, locale) })} variant="outline" size="sm" onPress={() => onDay(nearest)} testID="desk-nearest-day" />
            ) : null}
        </View>
    );
}

/**
 * QuickDesk: branch → day → master working there that day → service the master performs → free
 * time → client (none, an existing account, or a new name and phone) → the booking.
 */
export default function QuickDeskTab({
    bizId,
    timezone,
    options,
    staffNotes,
}: {
    bizId: string;
    timezone: string;
    options: BookingOptions;
    /** Branch or contact of masters who share a name. */
    staffNotes: ReadonlyMap<string, string>;
}) {
    const { t, locale } = useLanguage();
    const planGate = usePlanFeatureGate({ bizId });
    const { showToast } = useToast();
    const queryClient = useQueryClient();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const today = todayInTz(timezone);
    const [branchId, setBranchIdState] = useState(options.branches.length === 1 ? options.branches[0].id : '');
    const [date, setDateState] = useState(today);
    const [pickedStaffId, setStaffIdState] = useState('');
    const [serviceId, setServiceId] = useState('');
    const [slot, setSlot] = useState('');
    const [creating, setCreating] = useState(false);

    const [clientMode, setClientModeState] = useState<ClientMode>('none');
    const [searchQ, setSearchQ] = useState('');
    const [debouncedQ, setDebouncedQ] = useState('');
    const [selectedKey, setSelectedKey] = useState('');
    // A guest picked «Из базы» filled the new-client fields: the booking stays a guest booking.
    const [guestPicked, setGuestPicked] = useState(false);
    const [newClientName, setNewClientName] = useState('');
    const [newClientPhone, setNewClientPhone] = useState('');
    const [sellOpen, setSellOpen] = useState(false);
    const sellsPackages = useBusinessSections({ bizId }).acceptsNew('visit_packages');
    // A new client's name / phone problem sits under its own field, which gets the focus.
    const [fieldError, setFieldError] = useState<{ field: 'name' | 'phone'; message: string } | null>(null);
    const nameRef = useRef<TextInput>(null);
    const phoneRef = useRef<TextInput>(null);

    // As on the website: a branch starts the form over; another day or master only asks for the free times again.
    const setBranchId = (value: string) => { setBranchIdState(value); setDateState(todayInTz(timezone)); setStaffIdState(''); setServiceId(''); setSlot(''); };
    const setDate = (value: string) => { setDateState(value); setSlot(''); };
    const setStaffId = (value: string) => { setStaffIdState(value); setSlot(''); };
    const setClientMode = (mode: ClientMode) => {
        setClientModeState(mode);
        setFieldError(null);
        setGuestPicked(false);
        if (mode !== 'new') { setNewClientName(''); setNewClientPhone(''); }
        if (mode !== 'existing') { setSearchQ(''); setDebouncedQ(''); setSelectedKey(''); }
    };
    const pickClient = (item: LookupClient) => {
        if (item.kind === 'account') { setSelectedKey(item.id); return; }
        setClientMode('new');
        setNewClientName(item.name?.trim() ?? '');
        setNewClientPhone(item.phone ?? '');
        setGuestPicked(true);
    };
    const openCard = (key: string) => navigation.navigate('ManageClientCard', { bizId, tz: timezone, clientRef: clientCardRef(key) });

    const locations = useQuery({
        queryKey: ['manage-work-locations', bizId, date],
        queryFn: () => fetchWorkLocations(bizId, date),
        enabled: options.staff.length > 0,
    });
    const staffIds = useMemo(() => options.staff.map((member) => member.id), [options.staff]);
    const serviceStaff = useQuery({
        queryKey: ['manage-service-staff', bizId, staffIds],
        queryFn: () => fetchServiceStaffMap(staffIds),
    });
    const transfers = useMemo(() => temporaryTransfersFor(locations.data ?? [], options.staff), [locations.data, options.staff]);

    // FE-08: without the day's work places it is unknown who works here, so no master is offered.
    const staffHere = useMemo(
        () => (branchId && locations.data ? staffWorkingInBranch(options.staff, branchId, date, transfers) : []),
        [branchId, locations.data, options.staff, date, transfers],
    );
    // The chosen master stays when the day changes, unless that day he works in another branch.
    const staffId = locations.data && !staffHere.some((member) => member.id === pickedStaffId) ? '' : pickedStaffId;
    // FE-08: fail closed; without the service-staff map every branch service would be offered.
    const services = useMemo(
        () => (serviceStaff.error || serviceStaff.data === undefined ? [] : servicesForMaster({
            services: options.services, staff: options.staff, staffId, branchId, date, transfers, serviceToStaffMap: serviceStaff.data,
        })),
        [serviceStaff.error, serviceStaff.data, options.services, options.staff, staffId, branchId, date, transfers],
    );
    const service = services.find((item) => item.id === serviceId);

    const scheduleContext = branchId && staffId
        ? resolveScheduleContext({
              staffId, dayStr: date, selectedBranchId: branchId, temporaryTransfers: transfers,
              staff: options.staff.map((member) => ({ id: member.id, branch_id: member.branch_id })),
          })
        : null;
    const slots = useQuery({
        queryKey: ['manage-desk-slots', bizId, branchId, staffId, serviceId, date, scheduleContext?.targetBranchId, scheduleContext?.isTemporaryTransfer],
        queryFn: async () => {
            const raw = await fetchFreeSlots({ bizId, serviceId, staffId, day: date });
            const filtered = filterSlotsByContext(raw, {
                staffId,
                branchId,
                targetBranchId: scheduleContext?.targetBranchId,
                isTemporaryTransfer: scheduleContext?.isTemporaryTransfer ?? false,
                minStart: addMinutes(new Date(), 30),
            });
            return Array.from(new Map(filtered.map((item) => [item.start_at, item])).values());
        },
        enabled: !!(branchId && staffId && service && scheduleContext && locations.data),
    });
    // The first free time is chosen, as on the website; a choice that disappeared is replaced.
    useEffect(() => {
        const list = slots.data ?? [];
        if (!list.some((item) => item.start_at === slot)) setSlot(list[0]?.start_at ?? '');
    }, [slots.data, slot]);

    useEffect(() => {
        const next = searchQ.trim();
        const timer = setTimeout(() => setDebouncedQ(next), next ? SEARCH_DELAY_MS : 0);
        return () => clearTimeout(timer);
    }, [searchQ]);
    const search = useQuery({
        queryKey: ['manage-desk-client-lookup', bizId, debouncedQ],
        queryFn: ({ signal }) => lookupClients(bizId, debouncedQ, signal),
        enabled: clientMode === 'existing' && !!debouncedQ,
    });
    const found: LookupClient[] = clientMode === 'existing' && debouncedQ === searchQ.trim() ? search.data ?? [] : [];
    const foundUsers = found.flatMap((item) => (item.kind === 'account' && item.accountId ? [{ id: item.accountId }] : []));
    const searchLoading = clientMode === 'existing' && !!searchQ.trim() && (debouncedQ !== searchQ.trim() || search.isFetching);
    const selectedClient = found.find((item) => item.id === selectedKey && item.kind === 'account' && !!item.accountId);
    const selectedClientId = selectedClient?.accountId ?? '';
    const clientState = { mode: clientMode, selectedClientId, foundUsers, searchLoading, newClientName, newClientPhone };

    const canCreate = !!(branchId && service && staffId && canSubmitClient(clientState)
        && staffHere.some((member) => member.id === staffId) && !slots.isFetching
        && (slots.data ?? []).some((item) => item.start_at === slot && item.staff_id === staffId));

    const create = async () => {
        if (!service) { showToast(t('ops.desk.errors.selectService'), 'error'); return; }
        if (!slot) { showToast(t('ops.desk.errors.noSlots'), 'error'); return; }
        if (!staffId) { showToast(t('ops.desk.errors.selectMaster'), 'error'); return; }
        const client = quickDeskClientPayload(clientState, t);
        if (!client.ok) {
            if (client.field) {
                setFieldError({ field: client.field, message: client.error });
                (client.field === 'name' ? nameRef : phoneRef).current?.focus();
            } else {
                showToast(client.error, 'error');
            }
            return;
        }
        setFieldError(null);
        setCreating(true);
        try {
            const bookingId = await createInternalBooking(internalBookingInput({
                bizId,
                branchId: targetBranchFor(options.staff, staffId, branchId, date, transfers),
                staffId,
                serviceId: service.id,
                startAt: slot,
                durationMin: service.duration_min,
                client: client.payload,
            }), t);
            showToast(t('ops.desk.created', { id: bookingId.slice(0, 8) }), 'success');
            setServiceId('');
            setStaffIdState('');
            setSlot('');
            setClientMode('none');
            void invalidateBookingEverywhere(queryClient);
        } catch (error) {
            showToast(getErrorMessage(error, t('ops.desk.errors.createFailed'), t), 'error');
        } finally {
            setCreating(false);
        }
    };

    const chipsLoading = <SkeletonBlock height={44} radius={22} width="70%" />;
    const parts = groupSlotsByPartOfDay(slots.data ?? [], timezone);
    const times: SlotGridGroup[] = (['morning', 'afternoon', 'evening'] as const).filter((part) => parts[part].length > 0).map((part) => ({
        key: part,
        label: t(`booking.time.${part}`),
        slots: parts[part].map((item) => ({ key: item.start_at, label: formatTimeSlot(item.start_at, timezone) })),
    }));

    return (
        <Screen
            keyboard
            testID="quickdesk-tab"
            footer={(
                <ActionBar
                    primary={{
                        title: creating ? t('ops.desk.creating') : t('ops.desk.create'),
                        onPress: () => void create(),
                        disabled: !canCreate || creating,
                        loading: creating,
                        testID: 'desk-create',
                    }}
                />
            )}
        >
            {/* The visit: branch → day → master → service → time, each step opens after the previous one. */}
            <Section title={t('ops.desk.visit')} caption={branchId ? undefined : t('ops.desk.description')} gap={space.lg}>
                <Field label={t('ops.desk.branch')}>
                    {options.branches.length === 0 ? <Text style={ui.muted}>{t('ops.desk.noBranches')}</Text> : (
                        <ChipGroup
                            options={options.branches.map((branch) => ({ key: branch.id, label: branch.name }))}
                            value={branchId || null}
                            onChange={setBranchId}
                            disabled={creating}
                            accessibilityLabel={t('ops.desk.branch')}
                            testID="desk-branch"
                        />
                    )}
                </Field>

                {branchId ? (
                    <Field label={t('ops.desk.date')}>
                        <DateNavigator value={date} onChange={setDate} minDate={today} timeZone={timezone} disabled={creating} testID="desk-date" />
                    </Field>
                ) : null}

                {branchId ? (
                    <Field label={t('ops.desk.master')}>
                        {locations.isLoading ? chipsLoading : locations.error ? (
                            <LoadError compact title={t('ops.desk.errors.staffLoad')} onRetry={() => void locations.refetch()} />
                        ) : staffHere.length === 0 ? <Text style={ui.muted}>{t('ops.desk.noStaff')}</Text> : (
                            <ChipGroup
                                options={staffHere.map((member) => ({ key: member.id, label: staffPickerLabel(member, staffNotes) }))}
                                value={staffId || null}
                                onChange={setStaffId}
                                disabled={creating}
                                accessibilityLabel={t('ops.desk.master')}
                                testID="desk-staff"
                            />
                        )}
                    </Field>
                ) : null}

                {staffId ? (
                    <Field label={t('ops.desk.service')}>
                        {serviceStaff.isLoading || locations.isLoading ? chipsLoading : serviceStaff.error ? (
                            <LoadError compact title={t('ops.desk.errors.servicesLoad')} onRetry={() => void serviceStaff.refetch()} />
                        ) : services.length === 0 ? (
                            <Text style={ui.muted}>
                                {t(options.services.some((item) => item.branch_id === branchId) ? 'ops.desk.noMasterServices' : 'ops.desk.noServices')}
                            </Text>
                        ) : (
                            <ChipGroup
                                options={services.map((item) => ({
                                    key: item.id,
                                    label: [getServiceName(item, locale), `${item.duration_min} ${t('ops.bookings.min')}`, formatBookingPrice(item, t)].filter(Boolean).join(' · '),
                                }))}
                                value={serviceId || null}
                                onChange={(value) => { setServiceId(value); setSlot(''); }}
                                disabled={creating}
                                accessibilityLabel={t('ops.desk.service')}
                                testID="desk-service"
                            />
                        )}
                    </Field>
                ) : null}

                {service ? (
                    <Field label={t('ops.desk.time')}>
                        {slots.isLoading || locations.isLoading ? chipsLoading : slots.error ? (
                            <LoadError compact title={t('ops.desk.errors.slotsLoad')} onRetry={() => void slots.refetch()} />
                        ) : times.length === 0 ? (
                            <EmptyDayNotice branchId={branchId} serviceId={service.id} staffId={staffId} day={date} today={today} onDay={setDate} />
                        ) : (
                            <SlotGrid groups={times} value={slot || null} onChange={(value) => { if (!creating) setSlot(value); }} columns={3} layout="rows" testID="desk-slot" />
                        )}
                    </Field>
                ) : null}
            </Section>

            <Section
                title={t('ops.desk.client')}
                caption={t(clientMode === 'none' ? 'ops.desk.clientNone.hint' : clientMode === 'existing' ? 'ops.desk.clientExisting.searchHint' : 'ops.desk.clientNew.formHint')}
            >
                {/* Three short choices share the width instead of chips running off the screen. */}
                <SegmentedTabs
                    tabs={[
                        { key: 'none', label: t('ops.desk.clientNone') },
                        { key: 'existing', label: t('ops.desk.clientExisting') },
                        { key: 'new', label: t('ops.desk.clientNew') },
                    ]}
                    value={clientMode}
                    onChange={(mode) => { if (!creating) setClientMode(mode); }}
                    testID="desk-client-mode"
                />
                {clientMode === 'existing' ? (
                    <>
                        <Input
                            value={searchQ}
                            onChangeText={(value) => { setSearchQ(value); setSelectedKey(''); }}
                            placeholder={t('ops.desk.searchPlaceholder')}
                            accessibilityLabel={t('ops.desk.searchPlaceholder')}
                            leadingIcon={<Ionicons name="search" size={18} color={colors.text.secondary} />}
                            autoCapitalize="none"
                            autoCorrect={false}
                            containerStyle={styles.flush}
                            testID="desk-client-search"
                        />
                        {searchLoading ? <Text style={ui.muted}>{t('ops.desk.searching')}</Text> : null}
                        {search.error && !searchLoading ? <Text style={[ui.muted, styles.danger]}>{t('ops.desk.errors.searchFailed')}</Text> : null}
                        {!searchLoading && !search.error && debouncedQ && found.length === 0 ? <Text style={ui.muted}>{t('ops.desk.notFound')}</Text> : null}
                        {found.length > 0 ? (
                            <ListGroup testID="desk-client-found">
                                {found.map((item, index) => (
                                    <LookupResultRow
                                        key={item.id}
                                        item={item}
                                        selected={item.id === selectedKey}
                                        disabled={creating}
                                        timeZone={timezone}
                                        onPick={() => pickClient(item)}
                                        // A platform account that is not a client yet has no card.
                                        onOpenCard={item.isClient && item.key ? () => openCard(item.key as string) : undefined}
                                        testID={`desk-client-found-${index}`}
                                    />
                                ))}
                            </ListGroup>
                        ) : null}
                        {selectedClient && sellsPackages ? (
                            <ListGroup>
                                <ListRow
                                    icon="pricetags-outline"
                                    iconTone="success"
                                    title={t('ops.packages.sell.button')}
                                    subtitle={t('ops.desk.clientMode.found')}
                                    onPress={() => { if (!planGate('visit_packages')) setSellOpen(true); }}
                                />
                            </ListGroup>
                        ) : null}
                    </>
                ) : null}
                {clientMode === 'new' ? (
                    <View>
                        {guestPicked ? <FeedbackBanner variant="info" message={t('clientCard.lookup.guestPicked')} compact /> : null}
                        <FormField
                            ref={nameRef}
                            label={t('ops.desk.clientName')}
                            required
                            value={newClientName}
                            onChangeText={(value) => { setNewClientName(value); if (fieldError?.field === 'name') setFieldError(null); }}
                            error={fieldError?.field === 'name' ? fieldError.message : undefined}
                            autoCapitalize="words"
                            returnKeyType="next"
                            onSubmitEditing={() => phoneRef.current?.focus()}
                            testID="desk-client-name"
                        />
                        <PhoneField
                            ref={phoneRef}
                            label={t('ops.desk.clientPhone')}
                            required
                            value={newClientPhone}
                            onChangeText={(value) => { setNewClientPhone(value); if (fieldError?.field === 'phone') setFieldError(null); }}
                            error={fieldError?.field === 'phone' ? fieldError.message : undefined}
                            autoComplete="off"
                            testID="desk-client-phone"
                        />
                    </View>
                ) : null}
            </Section>

            {selectedClient && sellsPackages ? (
                <SellPackageModal
                    bizId={bizId}
                    visible={sellOpen}
                    clientId={selectedClientId}
                    clientName={selectedClient.name ?? ''}
                    clientPhone={selectedClient.phone}
                    clientEmail={selectedClient.email}
                    branches={options.branches}
                    defaultBranchId={branchId}
                    onClose={() => setSellOpen(false)}
                />
            ) : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    emptyDay: { gap: space.sm, alignItems: 'flex-start' },
    flush: { marginBottom: 0 },
    danger: { color: colors.tone.danger.fg },
});
