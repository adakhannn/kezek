import { Ionicons } from '@expo/vector-icons';
import {
    Pressable,
    Text,
    View,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
} from 'react-native';

import { BusinessEntryRows } from '../../components/BusinessEntryRows';
import Avatar from '../../components/ui/Avatar';
import { StatusPill } from '../../components/ui/Badge';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import MotionPressable from '../../components/ui/MotionPressable';
import OfflineBanner from '../../components/ui/OfflineBanner';
import ScreenList from '../../components/ui/ScreenList';
import Section from '../../components/ui/Section';
import { SignOutRow } from '../../components/SignOutRow';
import { colors } from '../../constants/colors';
import type { Tone } from '../../constants/theme';
import { useUserRole } from '../../hooks/useUserRole';
import { useLanguage, type Locale } from '../../i18n';
import type { RootStackParamList } from '../../navigation/types';
import { businessTodayYmd } from '../../utils/businessWeek';
import { formatDate, formatTime } from '../../utils/format';
import { getStatusText } from '../../utils/i18n';
import { formatBookingDateLabel, formatShortMonth } from '../booking/bookingFormat';
import { styles } from './cabinetScreenStyles';
import { StaffInvitationsBlock } from './StaffInvitationsBlock';
import { AdministratorDeskRow } from '../../components/AdministratorDeskRow';
import { bookingTitle, type Booking } from './types';
import { VisitPackagesBlock } from './VisitPackagesBlock';
import { FavoritesCabinetEntry } from '../favorites/FavoritesScreen';
import { RebookBlock } from './RebookBlock';
import { openRebook, rebookTargetForVisit, useRebookCandidates } from '../rebook/rebookApi';
import ActiveQueueCard from '../queue/ActiveQueueCard';
import { useRankingsOpen } from '../rankings/useRankingsOpen';

export const CABINET_STACKED_HEADER_MAX_WIDTH = 420;

/** Distance from the bottom (px) at which the next history page starts loading (B11). */
const LOAD_MORE_THRESHOLD = 320;

const NO_BOOKINGS: Booking[] = [];

const DEFAULT_TZ = 'Asia/Bishkek';

export function shouldStackCabinetHeader(width: number) {
    return width <= CABINET_STACKED_HEADER_MAX_WIDTH;
}

export function isNearBottom({ layoutMeasurement, contentOffset, contentSize }: NativeScrollEvent, threshold = LOAD_MORE_THRESHOLD) {
    return layoutMeasurement.height + contentOffset.y >= contentSize.height - threshold;
}

/** The booking state as a tone of the shared status pill. */
export function bookingStatusTone(status: string): Tone {
    switch (status) {
        case 'paid':
            return 'success';
        case 'confirmed':
            return 'info';
        case 'hold':
            return 'warning';
        case 'cancelled':
            return 'danger';
        default:
            return 'neutral';
    }
}

/**
 * A row's status pill shows only when the status is not the tab's default (client design §4.6):
 * upcoming — «Подтверждено» is the default, so «В ожидании» shows; past — «Выполнено» is the default,
 * so «Отменено» / «Не пришёл» show.
 */
export function rowStatusVisible(status: string, isHistory: boolean): boolean {
    return isHistory ? status !== 'paid' : status !== 'confirmed';
}

/** The visit day of a booking in its business zone, as the date block shows it. */
function visitDay(booking: Booking, locale: Locale) {
    const tz = booking.business?.tz || DEFAULT_TZ;
    const ymd = businessTodayYmd(tz, new Date(booking.start_at));
    return { ymd, tz, label: formatBookingDateLabel(ymd, locale) };
}

type Props = {
    /** Signed-in user: the packages and invitations blocks load for them. */
    userId?: string;
    hasMoreBookings?: boolean;
    isFetchingMore?: boolean;
    loadMoreFailed?: boolean;
    onLoadMore?: () => void;
    onReview?: (booking: Booking) => void;
    userLabel: string;
    activeTab: 'upcoming' | 'history';
    isOfflineData: boolean;
    hasBookingsError: boolean;
    lastSyncAt: string | null;
    upcomingBookings: Booking[];
    pastBookings: Booking[];
    refreshing: boolean;
    onTabChange: (tab: 'upcoming' | 'history') => void;
    onRefresh: () => Promise<void>;
    onBookingPress: (bookingId: string) => void;
    onProfilePress: () => void;
};

/**
 * «Мои записи» (client design §4.6): the person (opens the profile), the next visit with its date
 * block, invitations, «Предстоящие | История» with compact rows, then «Записаться снова» and the
 * packages, «Для бизнеса» for who has no workspace yet, then account links.
 * The data state shows only when it matters: an offline copy or a failed refresh.
 * The visits are the rows of a virtualized list, everything else is its header and footer (audit M11).
 */
export function CabinetScreenSections({
    userId,
    hasMoreBookings = false,
    isFetchingMore = false,
    loadMoreFailed = false,
    onLoadMore,
    onReview,
    userLabel,
    activeTab,
    isOfflineData,
    hasBookingsError,
    lastSyncAt,
    upcomingBookings,
    pastBookings,
    refreshing,
    onTabChange,
    onRefresh,
    onBookingPress,
    onProfilePress,
}: Props) {
    const { t, locale } = useLanguage();
    // Audit P2: «Лучшие мастера» only once some city has a public top.
    const rankingsOpen = useRankingsOpen();
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { isBusinessManager, isStaff, isLoading: rolesLoading, loadError: rolesError } = useUserRole();
    const isHistory = activeTab === 'history';
    const visibleBookings = isHistory ? pastBookings : upcomingBookings;
    const featuredBooking = upcomingBookings[0] ?? null;
    // «Записаться снова» of a completed visit (docs/REBOOK.md): the visit's own `rebook`, or on an older
    // server the candidates (shared with the block below). Not on an offline copy.
    const rebookQuery = useRebookCandidates(isOfflineData ? null : userId);
    const syncLabel = lastSyncAt ? `${formatDate(lastSyncAt, locale)} • ${formatTime(lastSyncAt)}` : t('cabinet.sync.pending');

    // Older history pages load as the history list is scrolled to its end (B11).
    const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        if (isHistory && hasMoreBookings && !isFetchingMore && !loadMoreFailed && isNearBottom(event.nativeEvent)) {
            onLoadMore?.();
        }
    };

    const renderBooking = (booking: Booking) => {
        const target = isOfflineData ? null : rebookTargetForVisit(booking, rebookQuery.data);
        return (
            <BookingRow
                booking={booking}
                isHistory={isHistory}
                onPress={() => onBookingPress(booking.id)}
                onReview={!isOfflineData && onReview ? () => onReview(booking) : undefined}
                onRebook={target ? () => openRebook(navigation, target) : undefined}
            />
        );
    };

    const header = (
        <>
            <Pressable
                onPress={onProfilePress}
                style={({ pressed }) => [styles.hero, pressed ? styles.pressed : null]}
                accessibilityRole="button"
                accessibilityLabel={`${userLabel}, ${t('cabinet.header.profile')}`}
            >
                <Avatar name={userLabel} size={56} />
                <View style={styles.heroText}>
                    <Text style={styles.heroName} numberOfLines={1} ellipsizeMode="middle">
                        {userLabel}
                    </Text>
                    <Text style={styles.heroLink}>{t('cabinet.header.profile')}</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.text.tertiary} />
            </Pressable>

            {hasBookingsError ? (
                <OfflineBanner
                    title={t('cabinet.loadError.title')}
                    message={t('cabinet.loadError.bannerMessage')}
                    onRetry={() => void onRefresh()}
                    style={styles.banner}
                />
            ) : isOfflineData ? (
                <OfflineBanner
                    title={t('cabinet.offline.title')}
                    message={
                        lastSyncAt
                            ? t('cabinet.offline.messageSince', { date: syncLabel })
                            : t('cabinet.offline.message')
                    }
                    onRetry={() => void onRefresh()}
                    style={styles.banner}
                />
            ) : null}

            {/* The active live queue ticket first, with the «Очередь» label (docs/WALK_IN_QUEUE.md §11). */}
            {!isOfflineData ? <ActiveQueueCard testID="cabinet-active-queue" /> : null}

            {featuredBooking ? (
                <NextVisitCard booking={featuredBooking} onPress={() => onBookingPress(featuredBooking.id)} />
            ) : null}

            {userId ? <StaffInvitationsBlock userId={userId} /> : null}
            {/* A salon administrator works at the desk on the website (audit U15). */}
            {userId ? <AdministratorDeskRow testID="cabinet-administrator-desk" /> : null}

            <View style={styles.listBlock}>
                <View style={styles.tabs} accessibilityRole="tablist">
                    <CabinetTab
                        label={t('cabinet.stats.upcoming')}
                        accessibilityLabel={t('cabinet.bookings.upcomingTabLabel')}
                        count={upcomingBookings.length}
                        selected={activeTab === 'upcoming'}
                        onPress={() => onTabChange('upcoming')}
                    />
                    <CabinetTab
                        label={t('cabinet.stats.history')}
                        accessibilityLabel={t('cabinet.bookings.historyTabLabel')}
                        count={pastBookings.length}
                        selected={activeTab === 'history'}
                        onPress={() => onTabChange('history')}
                    />
                </View>

                {hasBookingsError ? (
                    <ErrorState
                        compact
                        title={t('cabinet.loadError.title')}
                        message={t('cabinet.loadError.listMessage')}
                        retryLabel={t('cabinet.ui.retry')}
                        onRetry={() => void onRefresh()}
                    />
                ) : visibleBookings.length > 0 ? null : (
                    <EmptyState
                        compact
                        icon={isHistory ? 'time-outline' : 'calendar-outline'}
                        title={isHistory ? t('cabinet.empty.historyTitle') : t('cabinet.empty.upcomingTitle')}
                        message={
                            isHistory
                                ? t('cabinet.empty.historyMessage')
                                : t('cabinet.empty.upcomingMessage')
                        }
                        action={isHistory ? undefined : (
                            <Button
                                title={t('cabinet.empty.upcomingAction')}
                                onPress={() => navigation.navigate('Main', { screen: 'Home' })}
                                size="sm"
                                testID="cabinet-empty-find-service"
                            />
                        )}
                    />
                )}
            </View>
        </>
    );

    const footer = (
        <>
            {isHistory && (hasMoreBookings || isFetchingMore || loadMoreFailed) ? (
                <View style={styles.loadMore} testID="cabinet-load-more">
                    {isFetchingMore ? (
                        <Text style={styles.footerHint}>{t('cabinet.bookings.loadingMore')}</Text>
                    ) : loadMoreFailed ? (
                        <>
                            <Text style={styles.footerHint}>{t('cabinet.bookings.loadMoreError')}</Text>
                            <Button title={t('cabinet.ui.retry')} onPress={() => onLoadMore?.()} variant="outline" size="sm" />
                        </>
                    ) : (
                        <Button title={t('cabinet.bookings.loadMore')} onPress={() => onLoadMore?.()} variant="outline" size="sm" />
                    )}
                </View>
            ) : null}
            {userId ? (
                <>
                    {!isOfflineData ? <RebookBlock userId={userId} /> : null}
                    {!isOfflineData ? <FavoritesCabinetEntry /> : null}
                    {!isOfflineData ? <VisitPackagesBlock userId={userId} /> : null}
                </>
            ) : null}

            {/* Somebody with no workspace yet finds how to start one here too; the others have it in Profile. */}
            {!rolesLoading && !rolesError && !isBusinessManager && !isStaff ? (
                <Section title={t('cabinet.forBusiness.title')}>
                    <BusinessEntryRows testID="cabinet-for-business" />
                </Section>
            ) : null}

            <ListGroup inset>
                {rankingsOpen ? (
                    <ListRow
                        icon="trophy-outline"
                        title={t('ratings.nav.top')}
                        subtitle={t('ratings.top.entryHint')}
                        subtitleNumberOfLines={3}
                        onPress={() => navigation.navigate('TopMasters')}
                        testID="cabinet-top-masters"
                    />
                ) : null}
                <ListRow
                    icon="settings-outline"
                    iconTone="neutral"
                    title={t('cabinet.footer.openProfile')}
                    onPress={onProfilePress}
                />
            </ListGroup>

            <SignOutRow />
        </>
    );

    return (
        <ScreenList
            data={hasBookingsError ? NO_BOOKINGS : visibleBookings}
            keyExtractor={(booking) => booking.id}
            renderItem={renderBooking}
            header={header}
            footer={footer}
            tabBar
            refreshing={refreshing}
            onRefresh={onRefresh}
            onScroll={handleScroll}
            scrollEventThrottle={200}
            testID="cabinet-screen"
        />
    );
}

function CabinetTab({ label, accessibilityLabel, count, selected, onPress }: {
    label: string;
    accessibilityLabel: string;
    count: number;
    selected: boolean;
    onPress: () => void;
}) {
    return (
        <Pressable
            style={[styles.tab, selected ? styles.tabSelected : null]}
            onPress={onPress}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={accessibilityLabel}
        >
            <Text style={[styles.tabLabel, selected ? styles.tabLabelSelected : null]} numberOfLines={1}>{label}</Text>
            {/* A count only when there is something to count (§4.6). */}
            {count > 0 ? (
                <View style={[styles.tabCount, selected ? styles.tabCountSelected : null]}>
                    <Text style={[styles.tabCountText, selected ? styles.tabLabelSelected : null]}>{count}</Text>
                </View>
            ) : null}
        </Pressable>
    );
}

/** The next visit: a date block (day over the month), then time, service and salon; the whole card opens it. */
function NextVisitCard({ booking, onPress }: { booking: Booking; onPress: () => void }) {
    const { t, locale } = useLanguage();
    const { tz, label } = visitDay(booking, locale);
    const service = bookingTitle(booking, locale) || t('cabinet.overview.upcomingFallback');
    const time = `${label.weekday}, ${formatTime(booking.start_at, tz)}–${formatTime(booking.end_at, tz)}`;
    const pending = booking.status === 'hold';
    return (
        <MotionPressable
            onPress={onPress}
            scale="subtle"
            accessibilityRole="button"
            accessibilityLabel={[
                t('cabinet.card.nextVisit'),
                `${label.weekday}, ${label.dayMonth}`,
                `${formatTime(booking.start_at, tz)}–${formatTime(booking.end_at, tz)}`,
                service,
                booking.business?.name,
                booking.walkIn ? t('queue.title') : null,
                pending ? getStatusText(booking.status, locale) : null,
            ].filter(Boolean).join(', ')}
            accessibilityHint={t('cabinet.bookings.itemHint')}
            testID="cabinet-next-visit"
        >
            <Card variant="plain" padding="md" style={styles.nextCard}>
                <View style={styles.nextDate}>
                    <Text style={styles.nextDay}>{label.day}</Text>
                    <Text style={styles.nextMonth} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{label.month}</Text>
                </View>
                <View style={styles.nextText}>
                    <Text style={styles.nextLabel}>{t('cabinet.card.nextVisit')}</Text>
                    <Text style={styles.nextWhen}>{time}</Text>
                    <Text style={styles.nextTitle} numberOfLines={2}>{service}</Text>
                    {booking.business?.name ? (
                        <Text style={styles.nextMeta} numberOfLines={1}>{booking.business.name}</Text>
                    ) : null}
                    {booking.walkIn ? <Text style={styles.nextMeta}>{t('queue.title')}</Text> : null}
                    {pending ? (
                        <StatusPill label={getStatusText(booking.status, locale)} tone={bookingStatusTone(booking.status)} style={styles.nextPill} />
                    ) : null}
                </View>
            </Card>
        </MotionPressable>
    );
}

/** One booking row: a 48 date block, the service, salon · time, a pill only when it is not the tab's default. */
function BookingRow({ booking, isHistory, onPress, onReview, onRebook }: {
    booking: Booking;
    isHistory: boolean;
    onPress: () => void;
    onReview?: () => void;
    onRebook?: () => void;
}) {
    const { t, locale } = useLanguage();
    const { ymd, tz, label } = visitDay(booking, locale);
    const service = bookingTitle(booking, locale) || t('cabinet.ui.serviceFallback');
    const time = `${formatTime(booking.start_at, tz)}–${formatTime(booking.end_at, tz)}`;
    const salon = booking.business?.name || t('cabinet.card.noBusiness');
    const showPill = rowStatusVisible(booking.status, isHistory);
    const canReview = !!onReview && (booking.canReview || (!!booking.review && booking.status === 'paid'));
    const showRebook = isHistory && booking.status === 'paid' && !!onRebook;

    return (
        <MotionPressable
            onPress={onPress}
            scale="firm"
            accessibilityRole="button"
            accessibilityLabel={t('cabinet.bookings.itemLabel', {
                service,
                date: `${label.weekday}, ${label.dayMonth}`,
                time: [time, booking.walkIn ? t('queue.title') : null, showPill ? getStatusText(booking.status, locale) : null].filter(Boolean).join(', '),
            })}
            accessibilityHint={t('cabinet.bookings.itemHint')}
            testID={`cabinet-booking-${booking.id}`}
        >
            <Card variant="plain" padding="md" style={styles.row}>
                <View style={styles.rowMain}>
                    <View style={styles.rowDate}>
                        <Text style={styles.rowDay}>{label.day}</Text>
                        <Text style={styles.rowMonth} numberOfLines={1}>{formatShortMonth(ymd, locale)}</Text>
                    </View>
                    <View style={styles.rowText}>
                        <Text style={styles.rowService} numberOfLines={1}>{service}</Text>
                        {/* The time first: beside a status there is no room for both, and the salon's name is the part that may be cut. */}
                        <Text style={styles.rowMeta} numberOfLines={1}>{`${time} · ${salon}`}</Text>
                        {booking.walkIn ? <Text style={styles.rowMeta} testID={`cabinet-walk-in-${booking.id}`}>{t('queue.title')}</Text> : null}
                    </View>
                    {showPill ? (
                        <StatusPill label={getStatusText(booking.status, locale)} tone={bookingStatusTone(booking.status)} />
                    ) : null}
                </View>
                {booking.review || canReview || showRebook ? (
                    <View style={styles.rowActions}>
                        {booking.review ? (
                            <Text style={styles.footerHint}>{t('cabinet.card.reviewed', { rating: booking.review.rating })}</Text>
                        ) : null}
                        <View style={styles.rowActionsEnd}>
                            {canReview ? (
                                <Button
                                    title={t(booking.review ? 'cabinet.review.edit' : 'cabinet.review.create')}
                                    onPress={onReview as () => void}
                                    variant="ghost"
                                    size="sm"
                                    testID={`booking-review-${booking.id}`}
                                />
                            ) : null}
                            {showRebook ? (
                                <Button
                                    title={t('cabinet.row.rebook')}
                                    onPress={onRebook as () => void}
                                    variant="ghost"
                                    size="sm"
                                    accessibilityLabel={`${t('cabinet.bookings.card.actions.bookAgain')}: ${service}`}
                                    testID={`booking-book-again-${booking.id}`}
                                />
                            ) : null}
                        </View>
                    </View>
                ) : null}
            </Card>
        </MotionPressable>
    );
}
