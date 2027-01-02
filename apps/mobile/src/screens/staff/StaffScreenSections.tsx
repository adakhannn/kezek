import { canAskForReview } from '@shared-client/reviewRating';
import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import ClientContactActions from '../../components/ClientContactActions';
import SegmentedTabs from '../../components/SegmentedTabs';
import { HelpRow } from '../../components/HelpRow';
import { SignOutRow } from '../../components/SignOutRow';
import { StaffQrRow, type StaffQrLink } from '../../components/StaffQr';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { SkeletonList } from '../../components/ui/Skeleton';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useNow } from '../../hooks/useNow';
import { useLanguage } from '../../i18n';
import { localizedClientName } from '../../utils/clientName';
import { formatDate, formatTime } from '../../utils/format';
import { getServiceName } from '../../utils/i18n';
import { PinnedMark } from '../manage/clients/PinnedNotesNotice';
import type { PinnedByBooking } from '../manage/clients/clientNotes';
import { BookingStatusPill } from './bookingStatusPill';
import { canMarkOwnVisit } from './ownVisit';
import { ReviewQrButton } from './ReviewQrButton';
import { StaffAvatarEditor } from './StaffAvatarEditor';
import { StaffRankingBlock } from './StaffRankingBlock';
import type { StaffBookingsTab, StaffInfo, UpcomingBooking } from './types';
import { staffServicePriceKey, type StaffService } from './useStaffServices';

export type StaffBookingsList = {
    tab: StaffBookingsTab;
    onTabChange: (tab: StaffBookingsTab) => void;
    bookings: UpcomingBooking[];
    isLoading: boolean;
    error: Error | null;
    hasMore: boolean;
    isLoadingMore: boolean;
    onLoadMore: () => void;
    onRetry: () => void;
    onOpenBooking: (bookingId: string) => void;
    /** «Важно»: pinned client notes of the shown bookings (client card step 2); the text is in the details. */
    pinned?: PinnedByBooking;
    /** «Не смогу принять» sent and waiting for the managers. */
    asked?: ReadonlySet<string>;
    /** «Пришёл» on the master's own started visit, only while «Финансы» are off (docs/BUSINESS_SECTIONS.md). */
    onMarkVisit?: (booking: UpcomingBooking) => void;
    /** The day «Финансы» were switched off: earlier visits are for a manager. */
    marksFrom?: string | null;
    markingId?: string | null;
};

type Props = {
    staffInfo: StaffInfo;
    list: StaffBookingsList;
    refreshing: boolean;
    onRefresh: () => Promise<void>;
    /** Both absent while the owner keeps «Финансы» off: no shift is opened then. */
    onOpenShiftQuick?: () => void;
    onOpenShifts?: () => void;
    /** «Финансы» are off and this phone still holds rows of a shift that were not sent. */
    unsentShift?: boolean;
    onOpenSchedule: () => void;
    /** The master's own link for clients, the ready texts and the poster: a page of the website. */
    onOpenShare?: () => void;
    /** «Показать QR»: the client points a camera at the master's phone. */
    qr?: StaffQrLink | null;
    /** «Закупки» of the branch (supplies SPEC §7); absent while the server does not have the feature. */
    onOpenSupplies?: () => void;
    /** The entry's second line: the planned date and how many items are listed. */
    suppliesSubtitle?: string;
    /** Shown when the person works in several businesses. */
    onChangeBusiness?: () => void;
    /** The website's "Создать запись": book a client who calls or comes in. */
    onCreateBooking?: () => void;
    /** "Мои услуги" of the website's staff cabinet; undefined while loading. */
    services?: StaffService[];
    /** «Живая очередь» of the master (docs/WALK_IN_QUEUE.md §11); renders nothing while the queue is off. */
    queueBlock?: ReactNode;
};

/**
 * The master's workspace tab: the master with their photo, where they work, the shift as the one
 * primary action, the other tools as rows, their services and their bookings.
 */
export function StaffScreenSections({
    staffInfo,
    list,
    refreshing,
    onRefresh,
    onOpenShiftQuick,
    onOpenShifts,
    unsentShift = false,
    onOpenSchedule,
    onOpenShare,
    qr,
    onOpenSupplies,
    suppliesSubtitle,
    onChangeBusiness,
    onCreateBooking,
    services,
    queueBlock,
}: Props) {
    const { t, locale } = useLanguage();
    const tz = staffInfo.business?.tz;
    const hasPlace = !!(staffInfo.business || staffInfo.branch || onChangeBusiness);

    return (
        <Screen tabBar refreshing={refreshing} onRefresh={onRefresh} testID="staff-screen">
            {/* The header says "Работа": the screen opens with the master themselves, photo first. */}
            <StaffAvatarEditor staffId={staffInfo.id} name={staffInfo.full_name} avatarUrl={staffInfo.avatar_url} />

            <View style={styles.actions}>
                {onOpenShiftQuick ? (
                    <Button
                        title={t('staff.myShift')}
                        onPress={onOpenShiftQuick}
                        size="lg"
                        fullWidth
                        leadingIcon={<Ionicons name="time-outline" size={20} color={colors.accent.onFill} />}
                    />
                ) : null}
                {unsentShift ? <FeedbackBanner variant="warning" message={t('sections.financeOff.unsaved')} compact /> : null}
                <ListGroup inset>
                    {onCreateBooking ? (
                        <ListRow
                            icon="add-circle-outline"
                            title={t('parity.staffBooking.title')}
                            onPress={onCreateBooking}
                            accessibilityHint={t('parity.staffBooking.clientDescription')}
                        />
                    ) : null}
                    <ListRow icon="calendar-outline" iconTone="info" title={t('staff.workspace.schedule')} onPress={onOpenSchedule} />
                    {onOpenSupplies ? (
                        <ListRow
                            icon="cart-outline"
                            iconTone="warning"
                            title={t('supplies.title')}
                            subtitle={suppliesSubtitle}
                            onPress={onOpenSupplies}
                            testID="staff-supplies-entry"
                        />
                    ) : null}
                    <StaffQrRow link={qr} own />
                    {onOpenShare ? (
                        <ListRow
                            icon="qr-code-outline"
                            title={t('share.openMaster')}
                            subtitle={t('share.openMaster.text')}
                            onPress={onOpenShare}
                            accessibilityHint={t('share.openHint')}
                            testID="staff-share-entry"
                        />
                    ) : null}
                    {onOpenShifts ? <ListRow icon="stats-chart-outline" iconTone="success" title={t('staff.workspace.stats')} onPress={onOpenShifts} /> : null}
                </ListGroup>
            </View>

            {queueBlock}

            {hasPlace ? (
                <Section title={t('staff.workspace.placeTitle')}>
                    <ListGroup inset>
                        {staffInfo.business ? (
                            <ListRow icon="business-outline" iconTone="neutral" title={t('staff.workspace.business')} value={staffInfo.business.name} />
                        ) : null}
                        {staffInfo.branch ? (
                            <ListRow icon="location-outline" iconTone="neutral" title={t('staff.workspace.branch')} value={staffInfo.branch.name} />
                        ) : null}
                        {onChangeBusiness ? (
                            <ListRow
                                icon="swap-horizontal-outline"
                                title={t('staff.workspace.changeBusiness')}
                                onPress={onChangeBusiness}
                                accessibilityHint={t('staff.workspace.changeBusinessHint')}
                            />
                        ) : null}
                    </ListGroup>
                </Section>
            ) : null}

            {services ? (
                <Section title={t('parity.staffServices.title', { count: services.length })} testID="staff-services">
                    {services.length === 0 ? (
                        <EmptyState compact icon="cut-outline" title={t('parity.staffServices.empty')} />
                    ) : (
                        <ListGroup inset>
                            {services.map((service) => {
                                const price = staffServicePriceKey(service, locale);
                                return (
                                    <ListRow
                                        key={service.id}
                                        icon="cut-outline"
                                        title={getServiceName(service, locale)}
                                        subtitle={t('parity.staffServices.duration', { minutes: String(service.duration_min) })}
                                        value={price ? t(price.key, price.params) : undefined}
                                    />
                                );
                            })}
                        </ListGroup>
                    )}
                </Section>
            ) : null}

            <Section title={t('staff.workspace.upcoming')}>
                <SegmentedTabs
                    tabs={[
                        { key: 'upcoming', label: t('staff.workspace.tabUpcoming') },
                        { key: 'past', label: t('staff.workspace.tabPast') },
                    ]}
                    value={list.tab}
                    onChange={list.onTabChange}
                    testID="staff-bookings-tabs"
                />

                {list.onMarkVisit && list.marksFrom ? <FeedbackBanner variant="info" message={t('sections.ownVisit.hint', { date: formatDate(list.marksFrom, locale, tz) })} compact /> : null}

                {list.error && list.bookings.length === 0 ? (
                    <ErrorState compact title={t('staff.workspace.bookingsLoadError')} onRetry={list.onRetry} />
                ) : list.bookings.length > 0 ? (
                    <>
                        <ListGroup>
                            {list.bookings.map((booking) => (
                                <BookingItem
                                    key={booking.id}
                                    booking={booking}
                                    tz={tz}
                                    important={!!list.pinned?.[booking.id]}
                                    asked={!!list.asked?.has(booking.id)}
                                    onOpen={() => list.onOpenBooking(booking.id)}
                                    onMark={list.onMarkVisit && canMarkOwnVisit(booking, list.marksFrom) ? () => list.onMarkVisit?.(booking) : undefined}
                                    marking={list.markingId === booking.id}
                                />
                            ))}
                        </ListGroup>
                        {list.hasMore ? (
                            <Button
                                title={t('staff.workspace.loadMore')}
                                onPress={list.onLoadMore}
                                loading={list.isLoadingMore}
                                variant="outline"
                                fullWidth
                            />
                        ) : null}
                    </>
                ) : list.isLoading ? (
                    <SkeletonList rows={3} avatar={false} />
                ) : (
                    <EmptyState
                        compact
                        icon="calendar-outline"
                        title={t(list.tab === 'upcoming' ? 'staff.workspace.emptyTitle' : 'staff.workspace.pastEmptyTitle')}
                        message={t(list.tab === 'upcoming' ? 'staff.workspace.emptyMessage' : 'staff.workspace.pastEmptyMessage')}
                        action={list.tab === 'upcoming' && onCreateBooking ? (
                            <Button title={t('parity.staffBooking.title')} onPress={onCreateBooking} variant="outline" fullWidth />
                        ) : undefined}
                    />
                )}
            </Section>

            <StaffRankingBlock staffId={staffInfo.id} />

            <ListGroup inset>
                <HelpRow role="master" />
            </ListGroup>

            <SignOutRow />
        </Screen>
    );
}

/** One booking: start time on the left, service and client, the status, and the client's contacts. */
function BookingItem({ booking, tz, important, asked, onOpen, onMark, marking }: {
    booking: UpcomingBooking; tz: string | null | undefined; important?: boolean; asked?: boolean; onOpen: () => void; onMark?: () => void; marking?: boolean;
}) {
    // A list left open gets the button of a visit when it begins.
    const { now } = useNow();
    const { t, locale } = useLanguage();
    const service = getServiceName(booking.service, locale) || t('staff.service');
    const start = formatTime(booking.start_at, tz);
    return (
        <View style={styles.booking}>
            <Pressable
                onPress={onOpen}
                accessibilityRole="button"
                accessibilityHint={t('staff.workspace.openBookingHint')}
                style={({ pressed }) => [styles.bookingRow, pressed ? styles.pressed : null]}
                testID={`staff-booking-${booking.id}`}
            >
                <View style={styles.timeBox}>
                    <Text style={styles.timeText}>{start}</Text>
                </View>
                <View style={styles.bookingBody}>
                    <Text style={styles.bookingService} numberOfLines={2}>{service}</Text>
                    {booking.client_name ? (
                        <Text style={styles.bookingMeta} numberOfLines={1}>
                            {t('staff.workspace.bookingClient', { name: localizedClientName(booking.client_name, t) ?? booking.client_name })}
                        </Text>
                    ) : null}
                    <Text style={styles.bookingMeta}>
                        {formatDate(booking.start_at, locale, tz)} · {start}–{formatTime(booking.end_at, tz)}
                    </Text>
                    {booking.walkIn ? <Text style={styles.bookingMeta} testID={`staff-booking-walk-in-${booking.id}`}>{t('queue.title')}</Text> : null}
                    {booking.clientNote ? <Text style={styles.bookingNote} testID={`staff-booking-note-${booking.id}`}>{t('booking.note.team')}: {booking.clientNote}</Text> : null}
                </View>
                <View style={styles.bookingTrailing}>
                    <BookingStatusPill status={booking.status} />
                    {asked ? <Badge label={t('cancelRequest.badge')} testID={`staff-booking-asked-${booking.id}`} /> : null}
                    {important ? <PinnedMark testID={`staff-booking-pinned-${booking.id}`} /> : null}
                </View>
            </Pressable>
            {onMark ? <Button title={t('sections.ownVisit.mark')} onPress={onMark} loading={marking} variant="outline" fullWidth testID={`own-visit-mark-${booking.id}`} /> : null}
            {canAskForReview(booking, now.getTime()) ? <ReviewQrButton bookingId={booking.id} /> : null}
            <ClientContactActions phone={booking.client_phone} />
        </View>
    );
}

const styles = StyleSheet.create({
    actions: { gap: space.md },
    booking: { paddingVertical: space.md, gap: space.sm },
    bookingRow: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
    pressed: { opacity: colors.interactive.pressedOpacity },
    timeBox: {
        minWidth: 56,
        paddingVertical: space.sm,
        paddingHorizontal: space.xs,
        borderRadius: radii.md,
        backgroundColor: colors.tone.accent.bg,
        alignItems: 'center',
    },
    timeText: { ...typeScale.bodyStrong, color: colors.tone.accent.fg },
    bookingBody: { flex: 1, minWidth: 0, gap: space.xxs },
    bookingTrailing: { alignItems: 'flex-end', gap: space.xs },
    bookingService: { ...typeScale.bodyStrong, color: colors.text.primary },
    bookingMeta: { ...typeScale.caption, color: colors.text.secondary },
    bookingNote: { ...typeScale.caption, color: colors.text.primary, marginTop: space.xxs },
});
