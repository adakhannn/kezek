import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import BookingStatusBadge from '../../components/BookingStatusBadge';
import ClientContactActions from '../../components/ClientContactActions';
import SegmentedTabs from '../../components/SegmentedTabs';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import ButtonRow from '../../components/ui/ButtonRow';
import Card from '../../components/ui/Card';
import ChipGroup from '../../components/ui/ChipGroup';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import MotionPressable from '../../components/ui/MotionPressable';
import Screen from '../../components/ui/Screen';
import BookingsToDecideSection from '../../components/BookingsToDecideSection';
import { HelpRow } from '../../components/HelpRow';
import { SignOutRow } from '../../components/SignOutRow';
import Section from '../../components/ui/Section';
import { SkeletonList } from '../../components/ui/Skeleton';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { localizedClientName } from '../../utils/clientName';
import { formatDate, formatTime } from '../../utils/format';
import { getServiceName } from '../../utils/i18n';
import { manageMenuFor, type ManageMenuItem } from '../manage/manageMenu';
import { BookingLinkSection } from '../manage/overview/BookingLinkSection';
import type { LaunchChecklist, LaunchStepTarget } from '../manage/overview/overviewData';
import { SetupNextStep } from '../manage/overview/SetupNextStep';
import { availableManagerActions, FEED_PREVIEW, feedPreview } from './managerBookings';
import OpenCancelRequestsSection from './OpenCancelRequestsSection';
import type { Business, ManagerBooking, ManagerBookingAction, ManagerBookingsScope } from './types';

const ACTION_LABEL: Record<ManagerBookingAction, MobileI18nKey> = {
    confirm: 'manager.action.confirm',
    attended: 'manager.action.attended',
    no_show: 'manager.action.noShow',
    cancel: 'manager.action.cancel',
};
// A list of cards: no gradient (primary) button per card, as in the owner's bookings list.
const ACTION_VARIANT: Record<ManagerBookingAction, 'secondary' | 'outline' | 'ghost' | 'danger'> = {
    confirm: 'secondary',
    attended: 'secondary',
    no_show: 'outline',
    cancel: 'ghost',
};

type Props = {
    businesses: Business[];
    business: Business | null;
    onSelectBusiness: (bizId: string) => void;
    scope: ManagerBookingsScope;
    onScopeChange: (scope: ManagerBookingsScope) => void;
    bookings: ManagerBooking[];
    timezone: string | null;
    now: Date;
    bookingsLoading: boolean;
    bookingsError: Error | null;
    hasMore: boolean;
    isLoadingMore: boolean;
    onLoadMore: () => void;
    onRetryBookings: () => void;
    pendingBookingId: string | null;
    onAction: (booking: ManagerBooking, action: ManagerBookingAction) => void;
    onOpenBooking: (bookingId: string) => void;
    /** «Новая запись»: the owner's booking form for the chosen business. */
    onCreateBooking: () => void;
    /** The launch checklist while clients cannot book yet: its next step stands in place of «Новая запись». */
    setup?: LaunchChecklist | null;
    onOpenSetupStep: (target: LaunchStepTarget) => void;
    /** The link for clients while they can book and nobody has come yet: it opens the day, «Новая запись» steps back. */
    firstLink?: string | null;
    refreshing: boolean;
    onRefresh: () => Promise<void>;
    onOpenWeb: () => void;
    /** A management section of the chosen business (the website's /dashboard pages). */
    onOpenManage: (item: ManageMenuItem) => void;
    /** Menu keys the server does not offer yet («Закупки» before the feature is on) or the owner switched off. */
    hiddenMenuKeys?: readonly string[];
    /** Sections the owner switched off: the last row says how many and opens «Разделы». 0 for others. */
    hiddenSections?: number;
    onOpenSections?: () => void;
};

/**
 * The Business tab: the header says «Бизнес», so the screen opens with the business itself (switcher, name and role) and what the day
 * needs: «Новая запись», what waits for a decision, the nearest visits of today. The management sections follow as an even grid with the
 * rarely used ones as a list under it.
 */
export function DashboardScreenSections(props: Props) {
    const { t, locale } = useLanguage();
    const { businesses, business, bookings, scope, timezone } = props;
    // «Показать все» holds for this business and tab only.
    const [expandedFeed, setExpandedFeed] = useState<string | null>(null);

    if (!business) {
        return (
            <Screen tabBar refreshing={props.refreshing} onRefresh={props.onRefresh} testID="dashboard-screen">
                <EmptyState
                    icon="business-outline"
                    title={t('staff.dashboard.emptyTitle')}
                    message={t('staff.dashboard.emptyMessage')}
                />
            </Screen>
        );
    }

    const menu = manageMenuFor(business.role).filter((item) => !props.hiddenMenuKeys?.includes(item.key));
    const tiles = menu.filter((item) => !item.rare);
    const rare = menu.filter((item) => item.rare);
    const allBookings = menu.find((item) => item.key === 'bookings');
    const allSteps = menu.find((item) => item.key === 'overview');
    const feedKey = `${business.id}:${scope}`;
    const preview = feedPreview(bookings, props.now, FEED_PREVIEW);
    const collapsed = expandedFeed !== feedKey && preview.length < bookings.length;
    const shown = collapsed ? preview : bookings;

    return (
        <Screen tabBar refreshing={props.refreshing} onRefresh={props.onRefresh} testID="dashboard-screen">
            <View style={styles.hero}>
                {businesses.length > 1 ? (
                    <ChipGroup
                        options={businesses.map((item) => ({ key: item.id, label: item.name }))}
                        value={business.id}
                        onChange={props.onSelectBusiness}
                        accessibilityLabel={t('manager.feed.businessLabel')}
                        testID="dashboard-business"
                    />
                ) : null}
                <Card variant="accent" padding="md" style={styles.businessCard}>
                    <View style={styles.businessTop}>
                        <View style={styles.businessIcon}>
                            <Ionicons name="storefront-outline" size={22} color={colors.text.primary} />
                        </View>
                        <View style={styles.businessText}>
                            <Text style={styles.businessName} numberOfLines={2} accessibilityRole="header">{business.name}</Text>
                            {business.address ? <Text style={styles.businessAddress} numberOfLines={2}>{business.address}</Text> : null}
                        </View>
                    </View>
                    {business.role ? <Badge label={t(`manager.role.${business.role}` as MobileI18nKey)} tone="neutral" size="md" /> : null}
                </Card>
            </View>

            {props.setup ? (
                <SetupNextStep checklist={props.setup} onOpenStep={props.onOpenSetupStep} onOpenAll={() => { if (allSteps) props.onOpenManage(allSteps); }} />
            ) : (
                <>
                    {props.firstLink ? <BookingLinkSection url={props.firstLink} bizName={business.name} ready bookable first /> : null}
                    <Button
                        title={t('ops.bookings.new')}
                        onPress={props.onCreateBooking}
                        variant={props.firstLink ? 'outline' : 'primary'}
                        leadingIcon={<Ionicons name="add" size={20} color={props.firstLink ? colors.text.primary : colors.accent.onFill} />}
                        fullWidth
                        testID="dashboard-new-booking"
                    />
                </>
            )}

            <BookingsToDecideSection bizId={business.id} timezone={props.timezone ?? business.tz ?? null} />
            <OpenCancelRequestsSection bizId={business.id} timezone={props.timezone ?? business.tz ?? null} onOpenBooking={props.onOpenBooking} />

            <Section
                title={t('manager.feed.title')}
                actionLabel={allBookings ? t('manager.feed.allBookings') : undefined}
                onAction={allBookings ? () => props.onOpenManage(allBookings) : undefined}
                gap={0}
            >
                <SegmentedTabs
                    tabs={[
                        { key: 'today', label: t('manager.feed.tabToday') },
                        { key: 'upcoming', label: t('manager.feed.tabUpcoming') },
                    ]}
                    value={scope}
                    onChange={props.onScopeChange}
                    testID="manager-bookings-tabs"
                />

                {props.bookingsError && bookings.length === 0 ? (
                    <ErrorState compact title={t('manager.feed.loadError')} onRetry={props.onRetryBookings} />
                ) : bookings.length > 0 ? (
                    <View style={styles.bookings}>
                        {shown.map((booking) => {
                            const actions = availableManagerActions(booking, props.now);
                            const pending = props.pendingBookingId === booking.id;
                            return (
                                <Card key={booking.id} variant="plain" padding="md" style={styles.booking}>
                                    <MotionPressable
                                        onPress={() => props.onOpenBooking(booking.id)}
                                        accessibilityRole="button"
                                        accessibilityHint={t('staff.workspace.openBookingHint')}
                                        scale="firm"
                                        testID={`manager-booking-${booking.id}`}
                                        style={styles.bookingBody}
                                    >
                                        <View style={styles.bookingHeader}>
                                            <Text style={styles.bookingTime}>
                                                {scope === 'upcoming' ? `${formatDate(booking.start_at, locale, timezone)} · ` : ''}
                                                {formatTime(booking.start_at, timezone)}–{formatTime(booking.end_at, timezone)}
                                            </Text>
                                            <BookingStatusBadge status={booking.status} />
                                        </View>
                                        <Text style={styles.bookingService} numberOfLines={2}>
                                            {getServiceName(booking.service, locale) || t('staff.service')}
                                        </Text>
                                        <Text style={styles.bookingMeta} numberOfLines={1}>
                                            {localizedClientName(booking.client_name, t) ? t('manager.feed.client', { name: localizedClientName(booking.client_name, t) as string }) : t('manager.feed.clientUnknown')}
                                        </Text>
                                        {booking.staff_name ? <Text style={styles.bookingMeta} numberOfLines={1}>{t('manager.feed.staff', { name: booking.staff_name })}</Text> : null}
                                        {booking.branch_name ? <Text style={styles.bookingMeta} numberOfLines={1}>{t('manager.feed.branch', { name: booking.branch_name })}</Text> : null}
                                        {booking.walk_in ? <Text style={styles.bookingMeta} testID={`manager-walk-in-${booking.id}`}>{t('queue.title')}</Text> : null}
                                    </MotionPressable>
                                    <ClientContactActions phone={booking.client_phone} />
                                    {actions.length > 0 ? (
                                        <ButtonRow columns={actions.length > 3 ? 2 : undefined} style={styles.bookingActions}>
                                            {actions.map((action) => (
                                                <Button
                                                    key={action}
                                                    title={t(ACTION_LABEL[action])}
                                                    onPress={() => props.onAction(booking, action)}
                                                    variant={ACTION_VARIANT[action]}
                                                    size="sm"
                                                    disabled={!!props.pendingBookingId}
                                                    loading={pending}
                                                />
                                            ))}
                                        </ButtonRow>
                                    ) : null}
                                </Card>
                            );
                        })}
                        {collapsed ? (
                            <Button
                                title={t('manager.feed.showAll')}
                                onPress={() => setExpandedFeed(feedKey)}
                                variant="outline"
                                fullWidth
                                testID="manager-feed-show-all"
                            />
                        ) : props.hasMore ? (
                            <Button
                                title={t('manager.feed.loadMore')}
                                onPress={props.onLoadMore}
                                loading={props.isLoadingMore}
                                variant="outline"
                                fullWidth
                            />
                        ) : null}
                    </View>
                ) : props.bookingsLoading ? (
                    <SkeletonList rows={3} avatar={false} />
                ) : (
                    <EmptyState
                        compact
                        icon="calendar-clear-outline"
                        title={t(scope === 'today' ? 'manager.feed.emptyTodayTitle' : 'manager.feed.emptyUpcomingTitle')}
                        message={t('manager.feed.emptyMessage')}
                    />
                )}
            </Section>

            {menu.length > 0 ? (
                <Section title={t('manager.manage.sectionTitle')}>
                    {/* Rows of two equal cells: MotionPressable styles its inner view, so the cell
                        width is set on a wrapper here, not on the pressable. */}
                    <View style={styles.grid} testID="manage-menu">
                        {Array.from({ length: Math.ceil(tiles.length / 2) }, (_, row) => tiles.slice(row * 2, row * 2 + 2)).map((pair) => (
                            <View key={pair[0].key} style={styles.gridRow}>
                                {pair.map((item) => (
                            <View key={item.key} style={styles.gridCell}>
                            <MotionPressable
                                key={item.key}
                                onPress={() => props.onOpenManage(item)}
                                accessibilityRole="button"
                                accessibilityLabel={t(item.label)}
                                style={styles.tile}
                                testID={`manage-${item.key}`}
                            >
                                <View style={styles.tileIcon}>
                                    <Ionicons name={item.icon} size={18} color={colors.text.primary} />
                                </View>
                                <Text style={styles.tileLabel} numberOfLines={2}>{t(item.label)}</Text>
                            </MotionPressable>
                            </View>
                                ))}
                                {pair.length === 1 ? <View style={styles.gridCell} /> : null}
                            </View>
                        ))}
                    </View>
                    {rare.length > 0 || props.hiddenSections ? (
                        <ListGroup testID="manage-menu-rare">
                            {rare.map((item) => (
                                <ListRow
                                    key={item.key}
                                    icon={`${item.icon}-outline` as keyof typeof Ionicons.glyphMap}
                                    iconTone="neutral"
                                    title={t(item.label)}
                                    onPress={() => props.onOpenManage(item)}
                                    testID={`manage-${item.key}`}
                                />
                            ))}
                            {props.hiddenSections ? (
                                <ListRow icon="eye-off-outline" title={t('sections.more', { count: props.hiddenSections })} onPress={props.onOpenSections} testID="manage-more-sections" />
                            ) : null}
                        </ListGroup>
                    ) : null}
                </Section>
            ) : null}

            <ListGroup>
                <HelpRow role="owner" />
                <ListRow
                    icon="open-outline"
                    iconTone="neutral"
                    title={t('staff.dashboard.openWeb')}
                    onPress={props.onOpenWeb}
                />
            </ListGroup>

            <SignOutRow />
        </Screen>
    );
}

const styles = StyleSheet.create({
    hero: { gap: space.md },
    businessCard: { gap: space.md },
    businessTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    businessIcon: {
        width: 44,
        height: 44,
        borderRadius: radii.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.elevated,
    },
    businessText: { flex: 1, gap: space.xxs },
    businessName: { ...typeScale.title, color: colors.text.primary },
    businessAddress: { ...typeScale.caption, color: colors.text.secondary },
    grid: { gap: space.sm },
    gridRow: { flexDirection: 'row', gap: space.sm },
    gridCell: { flex: 1 },
    tile: {
        flex: 1,
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
    },
    tileIcon: {
        width: 32,
        height: 32,
        borderRadius: radii.sm,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.elevated,
    },
    tileLabel: { ...typeScale.callout, fontWeight: '600', color: colors.text.primary, flexShrink: 1 },
    bookings: { gap: space.sm },
    booking: { gap: space.sm },
    bookingBody: { gap: space.xs },
    bookingHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
    bookingTime: { ...typeScale.bodyStrong, color: colors.text.primary, flexShrink: 1, fontVariant: ['tabular-nums'] },
    bookingService: { ...typeScale.body, color: colors.text.primary },
    bookingMeta: { ...typeScale.caption, color: colors.text.secondary },
    bookingActions: { gap: space.sm },
});

