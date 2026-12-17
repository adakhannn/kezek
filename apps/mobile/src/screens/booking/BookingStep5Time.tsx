import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { addDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import { closedDaysNotices, closedDayText, closureSentences } from '@shared-client/branchClosures';
import { formatTimeSlot } from '@shared-client/formatters';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import { formatVisitWhen } from '@shared-client/visitFormat';
import type { Slot } from '@shared-client/types';

import { useBooking } from '../../contexts/BookingContext';
import { colors } from '../../constants/colors';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { layout, radii, space, tabular, typeScale } from '../../constants/theme';
import AvailabilityStrip from '../../components/ui/AvailabilityStrip';
import Button from '../../components/ui/Button';
import ChoiceChips, { type ChoiceChipItem } from '../../components/ui/ChoiceChips';
import DayStrip from '../../components/ui/DayStrip';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import OfflineBanner from '../../components/ui/OfflineBanner';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import SlotGrid, { type SlotGridGroup } from '../../components/ui/SlotGrid';
import SummaryBar from '../../components/ui/SummaryBar';
import { translatePlural, useLanguage, type Translate } from '../../i18n';
import { RootStackParamList } from '../../navigation/types';
import { trackMobileEvent } from '../../lib/analytics';
import { workingDaysOf } from '../../lib/workingDays';
import { getServiceName } from '../../utils/i18n';
import { useBookingPromotions } from '../bookingFlow/useBookingScreenData';
import { useBusinessPageData } from '../business/useBusinessPageData';
import BookingLoadError from './BookingLoadError';
import BranchSheet from './BranchSheet';
import MasterSheet, { SHEET_CLOSE_DELAY_MS } from './MasterSheet';
import { ANY_STAFF, pickSelectedServices, summarizeServices } from './bookingSelection';
import { BookingStepScreen, bookingStepStyles } from './BookingStepLayout';
import { formatBookingDateLabel, formatBookingPrice } from './bookingFormat';
import {
    TIME_STEP_DAYS,
    dayHeading,
    dayStripItems,
    durationText,
    liveStrip,
    monthCaption,
    nextOpenDay,
    nothingInRibbon,
    openingDay,
    salonCallHref,
    slotsForGrid,
} from './timeStepModel';
import { useBookingSessionUser } from './useBookingSessionUser';
import { useBookingStep2Services } from './useBookingStep2Services';
import { useBookingStep3Staff } from './useBookingStep3Staff';
import { useBookingStep4Dates } from './useBookingStep4Dates';
import { useBookingStep5Slots } from './useBookingStep5Slots';
import { useBookingWorkLocationsAnswer } from './useBookingWorkLocations';
import { useClientDayBookings } from './useClientDayBookings';
import { useDayCounts } from './useDayCounts';
import { useNearestSlotDay } from './useNearestSlotDay';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

type TimeSlot = Slot & {
    start_at: string;
    end_at: string;
    staff_id: string;
    branch_id: string;
};

const slotKey = (slot: { staff_id: string; start_at: string }) => `${slot.staff_id}:${slot.start_at}`;

/** Morning before 12:00, afternoon before 17:00, evening after (in the business zone). */
export function groupSlotsByPartOfDay<T extends { start_at: string }>(slots: readonly T[], timeZone: string): { morning: T[]; afternoon: T[]; evening: T[] } {
    const groups = { morning: [] as T[], afternoon: [] as T[], evening: [] as T[] };
    for (const slot of slots) {
        const hour = Number(formatInTimeZone(new Date(slot.start_at), timeZone, 'H'));
        if (hour < 12) groups.morning.push(slot);
        else if (hour < 17) groups.afternoon.push(slot);
        else groups.evening.push(slot);
    }
    return groups;
}

/** The «Время» frame while the salon, services or masters load: chips, ribbon, heading and 8 slots. */
export function TimeStepSkeleton({ label }: { label: string }) {
    return (
        <View accessibilityLabel={label} style={styles.skeletonPage} testID="booking-time-skeleton">
            <View style={styles.skeletonRow}>
                <SkeletonBlock width={150} height={36} radius={radii.chip} />
                <SkeletonBlock width={120} height={36} radius={radii.chip} />
            </View>
            <View style={styles.skeletonRow}>
                {Array.from({ length: 6 }, (_, index) => (
                    <SkeletonBlock key={index} width={56} height={72} radius={radii.card} />
                ))}
            </View>
            <SkeletonBlock width="60%" height={22} />
            <SlotSkeleton />
        </View>
    );
}

function SlotSkeleton() {
    const { t } = useLanguage();
    return (
        <View accessibilityLabel={t('booking.step5.loading')} style={styles.skeleton} testID="booking-slots-loading">
            <SkeletonBlock width="100%" height={28} radius={radii.xs} />
            {Array.from({ length: 8 }, (_, index) => (
                <SkeletonBlock key={index} width="31%" height={MIN_TOUCH_TARGET} radius={radii.chip} />
            ))}
        </View>
    );
}

/**
 * «Время» (direction C §5.3): the choice as chips (services → back to the salon page, master and
 * branch → sheets), the 14-day ribbon with free-time counts from package S (the chosen day's count is
 * the live number of time buttons), the day heading with the big strip built from the live slots,
 * the grid in Утро / День / Вечер rows — one button per time for «Любой мастер» — and the summary bar
 * once a time is chosen. Slot reads, holds and the booking call are those of the old step.
 * Slot times are in the business's own zone (businesses.tz, ARCH-11).
 */
export default function BookingStep5Time() {
    const navigation = useNavigation<NavigationProp>();
    const route = useRoute<RouteProp<RootStackParamList, 'BookingStep5Time'>>();
    const {
        bookingData,
        setServices,
        setServiceId,
        toggleServiceId,
        setStaff,
        setStaffId,
        setBranchId,
        setSelectedDate,
        setSelectedSlot,
        setRebookNearestDay,
    } = useBooking();
    const tz = resolveBusinessTimeZone(bookingData.business?.tz);
    const { t } = useLanguage();
    const locale = t.locale;
    const { dates: allDates, todayInTz } = useBookingStep4Dates(bookingData.business?.tz);
    const datesKey = allDates.slice(0, TIME_STEP_DAYS).join(',');
    const dates = useMemo(() => datesKey.split(','), [datesKey]);
    const isAny = bookingData.staffId === ANY_STAFF;
    const bizId = bookingData.business?.id;
    const branchId = bookingData.branchId;
    const serviceIds = bookingData.serviceIds;

    // The services and masters of the branch (the old service and master steps' reads and rules).
    const services = useBookingStep2Services({ bookingData, setServices, setServiceId });
    const staff = useBookingStep3Staff({ bookingData, setStaff, setStaffId });
    useBookingPromotions(bizId, bookingData.branches.map((branch) => branch.id), bookingData.business?.tz);

    // «Любой мастер» whenever no master is chosen (or the chosen one does not do these services here).
    useEffect(() => {
        if (bookingData.business && !bookingData.staffId && staff.staffData) setStaffId(ANY_STAFF);
    }, [bookingData.business, bookingData.staffId, staff.staffData, setStaffId]);

    const goToServices = (replace = false) => {
        const slug = bookingData.business?.slug;
        if (!slug) return;
        const params: RootStackParamList['Business'] = {
            slug,
            previewName: bookingData.business?.name,
            ...(branchId ? { branch: branchId } : {}),
            ...(serviceIds.length > 0 ? { service: serviceIds } : {}),
            ...(bookingData.staffId && !isAny ? { staff: bookingData.staffId } : {}),
            ...(bookingData.selectedDate ? { day: bookingData.selectedDate } : {}),
        };
        if (replace) navigation.replace('Business', params);
        else navigation.popTo('Business', params);
    };

    // Nothing left to book (the services are not offered here any more): the salon page.
    const leftForServices = useRef(false);
    useEffect(() => {
        if (leftForServices.current || !services.servicesData || serviceIds.length > 0) return;
        leftForServices.current = true;
        goToServices(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [services.servicesData, serviceIds.length]);

    // With the explicit schedules the server lists every working day: the others are days off of
    // the chosen master (any master of the branch for «Любой мастер») and have no free time. Used
    // when package S counts are not available.
    const workLocations = useBookingWorkLocationsAnswer(bizId, bookingData.business?.tz);
    const workingDays = workingDaysOf(workLocations.data, {
        branchId,
        staffIds: bookingData.staffId && !isAny ? [bookingData.staffId] : null,
    });
    const isDayOff = (date: string) => !!workingDays && !workingDays.has(date);

    // «Записаться снова» (docs/REBOOK.md): the step opens at the master's nearest day with free time.
    const rebook = bookingData.rebook;
    const nearestStatus = useNearestSlotDay({
        enabled: !!rebook?.searchDay,
        bizId,
        branchId,
        staffId: bookingData.staffId,
        serviceIds,
        totalDurationMin: totalDuration(bookingData),
        fromDay: todayInTz,
        onResult: setRebookNearestDay,
    });
    const searchingDay = nearestStatus === 'searching';

    const dayCounts = useDayCounts(branchId && serviceIds.length > 0 && bookingData.staffId && services.servicesData
        ? { branchId, serviceIds, staffId: isAny ? null : bookingData.staffId, from: todayInTz, days: TIME_STEP_DAYS }
        : null);
    const counts = dayCounts.counts;

    // The day: the carried one when it has free time, else the first day with free time (S counts);
    // without counts the first working day, as before. Never while «Записаться снова» is searching.
    const selectedDate = bookingData.selectedDate;
    const firstWorkingDay = dates.find((date) => !isDayOff(date)) ?? null;
    const needsDay = !selectedDate || !dates.includes(selectedDate) || isDayOff(selectedDate);
    useEffect(() => {
        if (searchingDay || dayCounts.isLoading) return;
        if (counts) {
            const next = openingDay(dates, selectedDate, counts);
            if (next) setSelectedDate(next);
            return;
        }
        if (workLocations.isLoading || !needsDay || !firstWorkingDay) return;
        if (firstWorkingDay !== selectedDate) setSelectedDate(firstWorkingDay);
    }, [searchingDay, dayCounts.isLoading, counts, dates, selectedDate, workLocations.isLoading, needsDay, firstWorkingDay, setSelectedDate]);

    const {
        slots,
        domainErrorMessage,
        isLoading: slotsLoading,
        refetch,
        showOfflineBanner,
        hasMore,
        loadMore,
        loadingMore,
        loadMoreFailed,
        worksElsewhere,
    } = useBookingStep5Slots(bookingData);
    const waitingForDay = !selectedDate && (dayCounts.isLoading || !!firstWorkingDay || !!counts);
    const isLoading = slotsLoading || searchingDay || waitingForDay;
    const { userId } = useBookingSessionUser();
    const dayBookings = useClientDayBookings({ bizId, day: selectedDate, timeZone: bookingData.business?.tz, userId });
    const dayBookingsCount = dayBookings.data ?? 0;

    const shown = useMemo(() => slotsForGrid((slots ?? []) as TimeSlot[], isAny), [slots, isAny]);
    const hasSlots = shown.length > 0;
    const slotsFailed = !hasSlots && (showOfflineBanner || !!domainErrorMessage);
    // The ribbon never contradicts the grid: the chosen day's bar is the number of buttons below.
    const live = selectedDate && !isLoading && !hasMore && !slotsFailed ? { day: selectedDate, count: shown.length } : null;
    const days = dayStripItems({ dates, today: todayInTz, locale, t, counts, countsLoading: dayCounts.isLoading, isDayOff, live });

    // Closed for dates: those days are struck through like days off, the banner says why and until when.
    const closedNotices = closedDaysNotices(dates.map((day) => ({ day, closure: counts?.get(day)?.closure })), todayInTz, locale, t);
    const closedDay = selectedDate ? counts?.get(selectedDate)?.closure : undefined;

    const staffName = (staffId: string) => bookingData.staff.find((person) => person.id === staffId)?.full_name ?? null;
    const parts = groupSlotsByPartOfDay(shown, tz);
    const groups: SlotGridGroup[] = (['morning', 'afternoon', 'evening'] as const)
        .filter((part) => parts[part].length > 0)
        .map((part) => ({
            key: part,
            label: t(`booking.time.${part}`),
            slots: parts[part].map((slot) => {
                const time = formatTimeSlot(slot.start_at, tz);
                const master = isAny ? staffName(slot.staff_id) : null;
                return { key: slotKey(slot), label: time, accessibilityLabel: master ? t('booking.time.slotWithMaster', { time, name: master }) : time };
            }),
        }));
    const selectedKey = bookingData.selectedSlot ? slotKey(bookingData.selectedSlot) : null;
    const strip = selectedDate && hasSlots
        ? liveStrip(shown.map((slot) => slot.start_at), counts?.get(selectedDate)?.window, selectedDate, tz, todayInTz)
        : null;
    const countLabel = !isLoading && hasSlots
        ? hasMore
            ? (counts?.get(selectedDate)?.count ? translatePlural(t, 'booking.time.freeCount', counts.get(selectedDate)!.count) : null)
            : translatePlural(t, 'booking.time.freeCount', shown.length)
        : null;

    const track = (step: string) => {
        if (!bizId) return;
        trackMobileEvent({ eventType: 'booking_flow_step', bizId, branchId: branchId || undefined, metadata: { step } });
    };

    const handleSelectDate = (date: string) => {
        setSelectedDate(date);
        track('date');
    };

    const handleSelectSlot = (key: string) => {
        const slot = shown.find((item) => slotKey(item) === key);
        if (!slot) return;
        setSelectedSlot(slot);
        track('slot');
    };

    // Sheets: from the chips, or opened on arrival by «Изменить» on «Проверка».
    const [sheet, setSheet] = useState<'master' | 'branch' | null>(null);
    const severalBranches = bookingData.branches.length > 1;
    const sheetParam = route.params?.sheet;
    useEffect(() => {
        if (!sheetParam) return;
        if (sheetParam === 'master' || severalBranches) setSheet(sheetParam);
        navigation.setParams({ sheet: undefined });
    }, [sheetParam, severalBranches, navigation]);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
    }, []);
    const closeSoon = () => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
        closeTimer.current = setTimeout(() => setSheet(null), SHEET_CLOSE_DELAY_MS);
    };

    const handleSelectMaster = (staffId: string) => {
        if (staffId !== bookingData.staffId) {
            setStaffId(staffId);
            track('staff');
        }
        closeSoon();
    };

    const handleSelectBranch = (nextBranchId: string, mapped: string[]) => {
        if (nextBranchId !== branchId && mapped.length > 0) {
            const keepStaff = bookingData.staffId;
            // The same services at that branch; a master who does not work there falls back to «Любой мастер».
            setBranchId(nextBranchId);
            setServiceId(mapped[0]);
            mapped.slice(1).forEach(toggleServiceId);
            setStaffId(keepStaff || ANY_STAFF);
            track('branch');
        }
        closeSoon();
    };

    if (services.hasError) {
        return (
            <BookingStepScreen step="time">
                <BookingLoadError title={t('booking.error.loadServices')} onRetry={services.retry} retrying={services.isRetrying} />
            </BookingStepScreen>
        );
    }
    if (!services.servicesData || (staff.isLoading && !staff.staffData)) {
        return (
            <BookingStepScreen step="time">
                <TimeStepSkeleton label={t('booking.step5.loading')} />
            </BookingStepScreen>
        );
    }

    // The hook's list, not the context copy (that one is set an effect later).
    const chosen = pickSelectedServices(services.servicesData, serviceIds);
    const total = summarizeServices(chosen);
    const branch = bookingData.branches.find((item) => item.id === branchId);
    const chips: ChoiceChipItem[] = [
        {
            key: 'services',
            strong: chosen.length === 1 ? getServiceName(chosen[0], locale) : translatePlural(t, 'discovery.salon.serviceCount', chosen.length),
            rest: total.durationMin > 0 ? durationText(total.durationMin, t) : null,
            onPress: () => goToServices(),
            accessibilityHint: t('booking.chips.servicesHint'),
        },
        {
            key: 'master',
            strong: isAny || !bookingData.staffId ? t('booking.step3.anyMaster') : staffName(bookingData.staffId) ?? t('booking.step3.anyMaster'),
            dropdown: true,
            onPress: () => setSheet('master'),
            accessibilityHint: t('booking.chips.masterHint'),
        },
        ...(severalBranches && branch ? [{
            key: 'branch',
            strong: branch.name,
            dropdown: true,
            onPress: () => setSheet('branch'),
            accessibilityHint: t('booking.chips.branchHint'),
        }] : []),
    ];

    const retry = () => void refetch();
    const nothingSoon = nothingInRibbon(dates, counts);
    const nearestOpen = counts && selectedDate
        ? nextOpenDay(dates, selectedDate, counts) ?? dates.find((date) => date !== selectedDate && counts.get(date)?.state === 'open') ?? null
        : null;

    let slotsBlock: ReactNode;
    if (isLoading) {
        slotsBlock = <SlotSkeleton />;
    } else if (hasSlots) {
        slotsBlock = (
            <SlotGrid
                groups={groups}
                value={selectedKey}
                onChange={handleSelectSlot}
                columns={3}
                layout="rows"
                testID="booking-slot"
            />
        );
    } else if (slotsFailed) {
        // The ribbon and the chips stay; the times failed to load.
        slotsBlock = (
            <ErrorState
                compact
                title={domainErrorMessage ?? undefined}
                message={domainErrorMessage ? t('booking.step5.errorHint') : undefined}
                retryLabel={t('booking.retry')}
                onRetry={retry}
                testID="booking-slots-error"
            />
        );
    } else if (worksElsewhere) {
        slotsBlock = (
            <View style={styles.empty} testID="booking-slots-elsewhere">
                <Text style={styles.emptyTitle}>{t('booking.step5.otherBranchTitle')}</Text>
                <Text style={styles.emptyText}>{t('booking.step5.otherBranchMessage')}</Text>
                {nearestOpen ? <NearestButton day={nearestOpen} onSelect={handleSelectDate} /> : null}
            </View>
        );
    } else if (!hasMore && nothingSoon) {
        slotsBlock = (
            <View style={styles.empty} testID="booking-slots-none-soon">
                <Text style={styles.emptyTitle} accessibilityLiveRegion="polite">{t('booking.time.noneTwoWeeks')}</Text>
                {!isAny ? (
                    <Button title={t('booking.time.otherMaster')} onPress={() => setSheet('master')} variant="outline" testID="booking-other-master" />
                ) : (
                    <CallSalonButton slug={bookingData.business?.slug} branchId={branchId} />
                )}
            </View>
        );
    } else if (!hasMore) {
        slotsBlock = (
            <View style={styles.empty} testID="booking-slots-empty">
                <Text style={styles.emptyTitle} accessibilityLiveRegion="polite">
                    {closedDay ? closedDayText(closedDay, selectedDate, todayInTz, locale, t) : t('booking.time.noSlots')}
                </Text>
                {nearestOpen ? (
                    <NearestButton day={nearestOpen} onSelect={handleSelectDate} />
                ) : !counts ? (
                    <NearestDayAction
                        key={selectedDate}
                        isAny={isAny}
                        fromDay={selectedDate}
                        nextOpenDay={selectedDate ? dates.find((date) => date > selectedDate && !isDayOff(date)) ?? null : null}
                        onSelect={handleSelectDate}
                    />
                ) : null}
            </View>
        );
    }

    const selectedSlot = bookingData.selectedSlot;
    const assigned = selectedSlot ? staffName(selectedSlot.staff_id) : null;
    const priceLabel = chosen.length > 1 ? formatBookingPrice(total, t) : formatBookingPrice(chosen[0], t);
    const footer = selectedSlot ? (
        <SummaryBar
            layout="stacked"
            title={formatVisitWhen(selectedSlot.start_at, selectedSlot.end_at, locale, tz)}
            meta={priceLabel}
            subtitle={[chosen.map((service) => getServiceName(service, locale)).join(', '), assigned].filter(Boolean).join(' · ')}
            actionLabel={t('booking.nav.next')}
            onAction={() => navigation.navigate('BookingStep6Confirm')}
            accessibilityLabel={t('booking.time.summaryRegion')}
            testID="booking-time-summary"
        />
    ) : null;

    return (
        <BookingStepScreen step="time" footer={footer}>
            <ChoiceChips items={chips} testID="booking-chips" />

            {/* «Записаться снова» whose master no longer takes online bookings (docs/REBOOK.md). */}
            {rebook?.staffNotice && isAny ? (
                <View testID="rebook-staff-notice">
                    <FeedbackBanner variant="warning" compact message={t('booking.rebook.staffUnavailable')} style={bookingStepStyles.banner} />
                </View>
            ) : null}
            {searchingDay ? (
                <FeedbackBanner variant="info" compact message={t('booking.rebook.searching')} style={bookingStepStyles.banner} />
            ) : null}
            {rebook?.nearestDay && rebook.nearestDay === selectedDate ? (
                <View testID="rebook-found-day">
                    <FeedbackBanner
                        variant="success"
                        compact
                        message={t('booking.rebook.foundDay', { day: dayName(t, selectedDate) })}
                        style={bookingStepStyles.banner}
                    />
                </View>
            ) : null}
            {rebook?.nearestDay === null ? (
                <View testID="rebook-nothing-soon">
                    <FeedbackBanner variant="warning" compact message={t('booking.rebook.nothingSoon')} style={bookingStepStyles.banner} />
                </View>
            ) : null}
            {showOfflineBanner && hasSlots ? <OfflineBanner onRetry={retry} style={bookingStepStyles.banner} /> : null}

            {/* C8: a reminder only; another booking on the same day is still allowed (web SlotPicker). */}
            {userId && dayBookingsCount > 0 ? (
                <FeedbackBanner
                    variant="warning"
                    title={t('booking.existingBookings.title')}
                    message={
                        dayBookingsCount === 1
                            ? t('booking.existingBookings.single')
                            : t('booking.existingBookings.several', { count: dayBookingsCount })
                    }
                    style={bookingStepStyles.banner}
                />
            ) : null}
            {userId && dayBookings.isError ? (
                <FeedbackBanner
                    variant="warning"
                    compact
                    title={t('booking.existingBookings.checkFailedTitle')}
                    message={t('booking.existingBookings.checkFailed')}
                    action={
                        <Button
                            title={t('booking.retry')}
                            onPress={() => {
                                void dayBookings.refetch();
                            }}
                            loading={dayBookings.isFetching}
                            variant="outline"
                            size="sm"
                        />
                    }
                    style={bookingStepStyles.banner}
                />
            ) : null}

            {closedNotices.map((item) => (
                <View key={item.text} testID="booking-branch-closed">
                    <FeedbackBanner variant="info" compact message={closureSentences(item.text, item.note)} style={bookingStepStyles.banner} />
                </View>
            ))}

            <View style={styles.days}>
                <Text style={styles.month} testID="booking-month">{monthCaption(dates, locale)}</Text>
                <DayStrip
                    days={days}
                    value={selectedDate || null}
                    onChange={handleSelectDate}
                    accessibilityLabel={t('booking.time.days')}
                    testID="booking-day"
                />
            </View>

            <View style={styles.dayBlock}>
                {selectedDate ? (
                    <View style={styles.headingRow}>
                        <Text style={styles.heading} accessibilityRole="header" testID="booking-day-heading">{dayHeading(selectedDate, locale)}</Text>
                        {countLabel ? <Text style={styles.count} testID="booking-day-count">{countLabel}</Text> : null}
                    </View>
                ) : null}
                {strip ? (
                    <AvailabilityStrip
                        key={selectedDate}
                        windowStart={strip.windowStart}
                        cells={strip.cells}
                        now={strip.nowMinutes}
                        size="big"
                        showText
                        animateOnMount
                        testID="booking-day-strip"
                    />
                ) : null}
                {slotsBlock}
            </View>

            {!isLoading && hasMore ? (
                <View style={styles.loadMore}>
                    <Text style={styles.loadMoreHint}>{t('booking.step5.partial')}</Text>
                    {loadMoreFailed ? (
                        <Text style={styles.loadMoreError} accessibilityLiveRegion="polite">
                            {t('booking.step5.loadMoreFailed')}
                        </Text>
                    ) : null}
                    <Button
                        title={t('booking.step5.loadMore')}
                        onPress={loadMore}
                        loading={loadingMore}
                        variant="outline"
                        fullWidth
                    />
                </View>
            ) : null}

            <MasterSheet
                visible={sheet === 'master'}
                onClose={() => setSheet(null)}
                staff={staff.staffData}
                loading={staff.isLoading}
                failed={staff.hasError}
                onRetry={staff.retry}
                value={bookingData.staffId}
                onSelect={handleSelectMaster}
            />
            {severalBranches ? (
                <BranchSheet
                    visible={sheet === 'branch'}
                    onClose={() => setSheet(null)}
                    bizId={bizId}
                    branches={bookingData.branches}
                    serviceIds={serviceIds}
                    value={branchId}
                    onSelect={handleSelectBranch}
                />
            ) : null}
        </BookingStepScreen>
    );
}

function totalDuration(bookingData: { serviceIds: string[]; services: { id: string; duration_min: number }[] }) {
    return bookingData.serviceIds.reduce(
        (sum, id) => sum + (bookingData.services.find((service) => service.id === id)?.duration_min ?? 0),
        0,
    );
}

function dayName(t: Translate, day: string) {
    const label = formatBookingDateLabel(day, t.locale);
    return `${label.weekday}, ${label.dayMonth}`;
}

/** «Ближайшее: чт, 10 декабря» — selects that day. */
function NearestButton({ day, onSelect }: { day: string; onSelect: (day: string) => void }) {
    const { t } = useLanguage();
    return (
        <Button
            title={t('booking.time.nearest', { day: dayName(t, day) })}
            onPress={() => onSelect(day)}
            variant="ghost"
            size="sm"
            testID="booking-nearest-day"
        />
    );
}

/**
 * Without package S counts, the way out of a day without free time: «Ближайшее: чт, 10 декабря» for
 * one master (the read-only search of «Записаться снова», from the next day, two weeks ahead),
 * «Следующий день» for any master. Keyed by the day, so each empty day searches once.
 */
function NearestDayAction({ isAny, fromDay, nextOpenDay: nextWorkingDay, onSelect }: {
    isAny: boolean;
    fromDay: string;
    nextOpenDay: string | null;
    onSelect: (day: string) => void;
}) {
    const { t } = useLanguage();
    const { bookingData } = useBooking();
    const [found, setFound] = useState<string | null>(null);
    const searchFrom = fromDay ? formatInTimeZone(addDays(new Date(`${fromDay}T12:00:00Z`), 1), 'UTC', 'yyyy-MM-dd') : '';
    const status = useNearestSlotDay({
        enabled: !isAny && !!fromDay,
        bizId: bookingData.business?.id,
        branchId: bookingData.branchId,
        staffId: bookingData.staffId,
        serviceIds: bookingData.serviceIds,
        totalDurationMin: totalDuration(bookingData),
        fromDay: searchFrom,
        onResult: setFound,
    });

    if (isAny) {
        if (!nextWorkingDay) return null;
        return (
            <Button
                title={t('booking.time.nextDay')}
                onPress={() => onSelect(nextWorkingDay)}
                variant="ghost"
                size="sm"
                testID="booking-next-day"
            />
        );
    }
    if (status === 'searching') {
        return <Text style={styles.emptyText} accessibilityLiveRegion="polite">{t('booking.rebook.searching')}</Text>;
    }
    if (status === 'found' && found) return <NearestButton day={found} onSelect={onSelect} />;
    if (status === 'none') {
        return <Text style={styles.emptyText}>{t('booking.rebook.nothingSoon')}</Text>;
    }
    return null;
}

/**
 * «Позвонить в салон» (W4 parity): read only in this rare state, from the salon page's cached data;
 * no phone (or the read failed) = no button.
 */
function CallSalonButton({ slug, branchId }: { slug: string | undefined; branchId: string | null | undefined }) {
    const { t } = useLanguage();
    const page = useBusinessPageData(slug);
    const data = page.data;
    const href = data ? salonCallHref(data.business, data.branches.find((item) => item.id === branchId)) : null;
    if (!href) return null;
    return (
        <Button
            title={t('booking.time.callSalon')}
            onPress={() => { void Linking.openURL(href).catch(() => undefined); }}
            variant="outline"
            leadingIcon={<Ionicons name="call-outline" size={20} color={colors.text.primary} />}
            testID="booking-call-salon"
        />
    );
}

const styles = StyleSheet.create({
    skeletonPage: { gap: layout.sectionGap },
    skeletonRow: { flexDirection: 'row', gap: 6, overflow: 'hidden' },
    skeleton: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    days: { gap: space.sm },
    month: { ...typeScale.caption, color: colors.text.tertiary },
    dayBlock: { gap: space.md },
    headingRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.md },
    heading: { ...typeScale.headline, color: colors.text.primary, flexShrink: 1 },
    count: { ...typeScale.caption, color: colors.text.tertiary, ...tabular },
    empty: { alignItems: 'flex-start', gap: space.sm, paddingVertical: space.md },
    emptyTitle: { ...typeScale.bodyStrong, color: colors.text.primary },
    emptyText: { ...typeScale.callout, color: colors.text.secondary },
    loadMore: { gap: space.sm },
    loadMoreHint: { ...typeScale.caption, color: colors.text.secondary, textAlign: 'center' },
    loadMoreError: { ...typeScale.caption, color: colors.tone.danger.fg, textAlign: 'center' },
});
