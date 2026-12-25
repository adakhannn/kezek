import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';

import BookingHistorySection from '../../components/BookingHistorySection';
import BookingMovedCard from '../../components/BookingMovedCard';
import BookingTeamActions from '../../components/BookingTeamActions';
import ClientNoteRow from '../../components/ClientNoteRow';
import Avatar from '../../components/ui/Avatar';
import { StatusPill } from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ListRow, { KeyValueRow, ListGroup } from '../../components/ui/ListRow';
import MotionPressable from '../../components/ui/MotionPressable';
import OfflineBanner from '../../components/ui/OfflineBanner';
import Screen from '../../components/ui/Screen';
import Section from '../../components/ui/Section';
import { colors } from '../../constants/colors';
import { useLanguage } from '../../i18n';
import { shortAddress } from '../../utils/address';
import { businessTodayYmd } from '../../utils/businessWeek';
import { formatDate, formatPrice, formatTime } from '../../utils/format';
import { getLocalizedText, getServiceName, getStatusText } from '../../utils/i18n';
import { formatBookingPrice, formatBookingWhen, visitPrice } from '../booking/bookingFormat';
import { bookingStatusTone } from '../cabinet/CabinetScreenSections';
import PinnedNotesNotice from '../manage/clients/PinnedNotesNotice';
import { styles } from './bookingDetailsStyles';
import { trackEndOf, type BookingDetails, type TimelineStep } from './types';

type IconName = keyof typeof Ionicons.glyphMap;

const DEFAULT_TZ = 'Asia/Bishkek';

type Props = {
    booking: BookingDetails;
    timelineSteps: TimelineStep[];
    canCancel: boolean;
    isCancelling: boolean;
    canReschedule: boolean;
    /** Started: only the business can cancel or reschedule now (R25-10). */
    startedNotice: boolean;
    benefitRescheduleNotice: boolean;
    primaryPhone: string | null;
    whatsapp?: string | null;
    onRepeat: () => void;
    /** «Записаться снова» of a completed visit instead of «Повторить запись» (docs/REBOOK.md). */
    repeatLabel?: string;
    onCancel: () => void;
    /** The client refuses a move by the salon: one tap, no question. */
    onRefuseMove?: () => void;
    onReschedule: () => void;
    /** The client's own visit that is still ahead: add it to the phone's calendar. */
    onCalendar?: () => void;
    onCall: () => void;
    onWhatsApp: () => void;
    /** A master or manager reads the booking (B1): no client actions. */
    isStaffView?: boolean;
    /** The client's place in the live queue is still held: «Моя очередь» instead of the status track (docs/WALK_IN_QUEUE.md). */
    inQueue?: boolean;
    /** Opens «Моя очередь»; absent without a connection. */
    onOpenQueue?: () => void;
    /** The details are the cabinet's offline copy saved then (B4). */
    offlineSavedAt?: string | null;
    onRetry?: () => void;
    canReview?: boolean;
    onReview?: () => void;
    canShowMap?: boolean;
    onShowMap?: () => void;
    onDirections?: () => void;
    /** An owner or manager read the booking: open it in the business cabinet with their actions. */
    onManage?: () => void;
    /** The master's view (client card step 2): the client's «Важно» notes. */
    pinnedText?: string | null;
    /** The master's view: «Карточка клиента»; disabled for a guest without a phone. */
    clientCard?: { available: boolean; onOpen: () => void };
};

/**
 * One booking under the «Запись» header (direction C §5.6): the visit on the page (status, date in
 * `display`, time in `time`, services, duration · price), quick actions (directions, call, WhatsApp),
 * the status track, the details (salon, master, branch → map), then the manage buttons at the end:
 * outline «Перенести запись», danger text «Отменить запись»; a completed visit: ink «Оставить отзыв»,
 * outline «Записаться снова» (→ «Время»).
 */
export function BookingDetailsSections({
    booking,
    timelineSteps,
    canCancel,
    isCancelling,
    canReschedule,
    startedNotice,
    benefitRescheduleNotice,
    primaryPhone,
    whatsapp = null,
    onRepeat,
    repeatLabel,
    onCancel,
    onRefuseMove,
    onReschedule,
    onCalendar,
    onCall,
    onWhatsApp,
    isStaffView = false,
    inQueue = false,
    onOpenQueue,
    offlineSavedAt = null,
    onRetry,
    canReview = false,
    onReview,
    canShowMap = false,
    onShowMap,
    onDirections,
    onManage,
    pinnedText = null,
    clientCard,
}: Props) {
    const { t, locale } = useLanguage();
    const tz = booking.business?.tz || DEFAULT_TZ;
    const services = booking.services ?? [];
    const promotion = booking.promotion ?? null;
    // An old row without a title carries the type code (first_visit_discount): show «Акция» instead.
    const promotionTitle = promotion
        ? getLocalizedText({ ru: promotion.title && /^[a-z0-9_]+$/.test(promotion.title) ? null : promotion.title, ky: promotion.title_ky, en: promotion.title_en }, locale)
        : '';
    const visitPackage = booking.package ?? null;
    // A prepaid visit is paid by the package: its «Итого» is accounting, not what the client owes (item 17).
    const prepaidPackage = !!visitPackage && (visitPackage.prepaid === true || visitPackage.kind === 'prepaid');
    const packageName = visitPackage
        ? getLocalizedText({ ru: visitPackage.name, ky: visitPackage.name_ky ?? null, en: visitPackage.name_en ?? null }, locale)
        : '';
    const payable = prepaidPackage ? visitPackage?.payable_amount ?? null : null;
    const finalAmount = promotion?.final_amount ?? (prepaidPackage ? null : visitPackage?.final_amount ?? null);
    const review = booking.review ?? null;
    const isOffline = !!offlineSavedAt;
    const price = formatBookingPrice(visitPrice(booking), t);
    const servicesTitle = services.length > 1
        ? services.map((item) => getServiceName(item, locale)).join(' + ')
        : getServiceName(booking.service, locale) || t('cabinet.ui.serviceFallback');
    const minutes = services.length > 1
        ? services.reduce((sum, item) => sum + (item.duration_min ?? 0), 0)
        : booking.service?.duration_min ?? 0;
    const heroMeta = [minutes > 0 ? t('booking.duration.minutes', { minutes }) : null, price].filter(Boolean).join(' · ');
    const dateLine = formatBookingWhen(businessTodayYmd(tz, new Date(booking.start_at)), null, tz, locale);
    const timeLine = `${formatTime(booking.start_at, tz)}–${formatTime(booking.end_at, tz)}`;
    const trackEnd = trackEndOf(booking.status);
    // «Закрыть и решить позже»: the client's confirmed visit lies on a day closed under it; the reason is not shown.
    const waitsForSalon = !isStaffView && booking.status === 'confirmed' && booking.day_closed === true;
    // The salon cancelled: the client learns it and why (docs/BOOKING_CANCELLATION.md); the team reads the history.
    const salonCancelled = trackEnd === 'cancelled' && !isStaffView && booking.cancellation?.by === 'business' ? booking.cancellation : null;
    const cancelReason = !salonCancelled?.reason_code || salonCancelled.reason_code === 'client_asked' ? null
        : salonCancelled.reason_code === 'other' ? salonCancelled.reason_text : t(`cancelReason.${salonCancelled.reason_code}`);

    const clientActions = !isStaffView && !isOffline;
    const showDirections = clientActions && canShowMap && !!onDirections;
    const showCall = clientActions && !!primaryPhone;
    const showWhatsApp = clientActions && !!whatsapp;
    const showReview = canReview && !!onReview;
    // A visit that is over (or cancelled) is repeated; an upcoming one is managed instead.
    const showRepeat = clientActions && !inQueue && !canCancel && !canReschedule;
    const branchAddress = shortAddress(booking.branch?.address);

    return (
        <Screen testID="booking-details-screen">
            {isOffline ? (
                <OfflineBanner
                    title={t('cabinet.details.offline.title')}
                    message={t('cabinet.details.offline.message', {
                        date: `${formatDate(offlineSavedAt, locale)} • ${formatTime(offlineSavedAt)}`,
                    })}
                    onRetry={onRetry}
                    style={styles.banner}
                />
            ) : null}

            <View style={styles.hero} testID="booking-details-hero">
                <View style={styles.heroTop}>
                    {inQueue ? null : (
                        <StatusPill
                            label={waitsForSalon ? t('cabinet.details.dayClosed.status') : getStatusText(booking.status, locale)}
                            tone={bookingStatusTone(waitsForSalon ? 'hold' : booking.status)}
                        />
                    )}
                    {booking.walk_in ? <Text style={styles.heroLabel} testID="booking-details-walk-in">{t('queue.title')}</Text> : null}
                </View>
                <Text style={styles.date} accessibilityRole="header">{dateLine}</Text>
                <Text style={styles.time}>{timeLine}</Text>
                <Text style={styles.serviceName} numberOfLines={2}>{servicesTitle}</Text>
                {heroMeta ? <Text style={styles.heroMeta}>{heroMeta}</Text> : null}
                {inQueue ? <Text style={styles.heroMeta}>{t('queue.client.visit.hint')}</Text> : null}
                {waitsForSalon ? <Text style={styles.heroMeta} testID="booking-details-day-closed">{t('cabinet.details.dayClosed.hint')}</Text> : null}
            </View>

            {showDirections || showCall || showWhatsApp ? (
                <View style={styles.quickRow} testID="booking-details-quick">
                    {showDirections ? (
                        <QuickAction icon="navigate-outline" label={t('cabinet.details.directions')} onPress={onDirections} testID="booking-quick-directions" />
                    ) : null}
                    {showCall ? (
                        <QuickAction
                            icon="call-outline"
                            label={t('cabinet.details.quick.call')}
                            accessibilityLabel={t('cabinet.details.call')}
                            onPress={onCall}
                            testID="booking-quick-call"
                        />
                    ) : null}
                    {showWhatsApp ? (
                        <QuickAction
                            icon="logo-whatsapp"
                            label={t('cabinet.details.quick.whatsapp')}
                            accessibilityLabel={t('cabinet.details.whatsapp')}
                            onPress={onWhatsApp}
                            testID="booking-quick-whatsapp"
                        />
                    ) : null}
                </View>
            ) : null}

            {!isStaffView && booking.move ? <BookingMovedCard move={booking.move} timezone={tz} refusing={isCancelling} onRefuse={canCancel ? onRefuseMove : undefined} /> : null}

            {trackEnd ? (
                <View
                    style={[styles.trackEnd, trackEnd === 'cancelled' ? styles.trackEndDanger : null]}
                    testID="booking-details-track-end"
                    accessible
                >
                    <Ionicons
                        name={trackEnd === 'cancelled' ? 'close-circle' : 'remove-circle-outline'}
                        size={20}
                        color={trackEnd === 'cancelled' ? colors.tone.danger.fg : colors.text.secondary}
                    />
                    <View style={styles.trackEndBody}>
                        <Text style={styles.trackEndText}>
                            {trackEnd === 'no_show' ? t('cabinet.details.track.noShow')
                                : salonCancelled?.reason_code === 'client_asked' ? t('bookingCancelled.asked')
                                : booking.walk_in && !isStaffView ? t(booking.cancellation?.by === 'client' ? 'queue.client.closed.clientLeft' : 'queue.client.closed.other')
                                : salonCancelled ? t('bookingCancelled.byBusiness') : t('cabinet.details.cancelled')}
                        </Text>
                        {cancelReason ? <Text style={styles.trackEndReason} testID="booking-cancel-reason">{t('bookingCancelled.reason', { reason: cancelReason })}</Text> : null}
                    </View>
                </View>
            ) : inQueue ? (
                onOpenQueue ? <Button title={t('queue.client.openTicket')} onPress={onOpenQueue} size="lg" fullWidth testID="booking-details-queue" /> : null
            ) : (
                <View style={styles.timelineRow} testID="booking-details-track">
                    {timelineSteps.map((step, index) => (
                        <View
                            key={step.key}
                            style={styles.timelineStep}
                            accessible
                            accessibilityLabel={t(step.labelKey)}
                            accessibilityState={{ checked: step.done }}
                        >
                            {index > 0 ? (
                                <View style={[styles.timelineConnector, step.done && styles.timelineConnectorDone]} />
                            ) : null}
                            <View style={[styles.timelineDot, step.done && styles.timelineDotDone]}>
                                {step.done ? <Ionicons name="checkmark" size={14} color={colors.accent.onFill} /> : null}
                            </View>
                            <Text style={[styles.timelineLabel, step.done && styles.timelineLabelDone]}>{t(step.labelKey)}</Text>
                        </View>
                    ))}
                </View>
            )}

            {isStaffView ? <PinnedNotesNotice text={pinnedText} testID="booking-details-pinned" /> : null}
            <ListGroup>
                {isStaffView ? (
                    <View testID="booking-details-client">
                        <KeyValueRow label={t('cabinet.details.client')} value={booking.client_name || t('cabinet.details.clientFallback')} />
                    </View>
                ) : null}
                {!isStaffView && booking.visitor_name ? <KeyValueRow label={t('cabinet.details.visitor')} value={booking.visitor_name} /> : null}
                {booking.business ? (
                    <KeyValueRow label={t('cabinet.details.salon')} value={booking.business.name} />
                ) : null}
                {booking.staff ? (
                    <KeyValueRow
                        label={t('cabinet.details.staff')}
                        value={booking.staff.full_name}
                        leading={<Avatar name={booking.staff.full_name} size={32} />}
                    />
                ) : null}
                {booking.branch ? (
                    <KeyValueRow
                        label={t('cabinet.details.branch')}
                        value={booking.branch.name}
                        detail={branchAddress}
                        onPress={canShowMap && onShowMap ? onShowMap : undefined}
                        accessibilityHint={canShowMap && onShowMap ? t('cabinet.details.showOnMap') : undefined}
                        testID="booking-details-branch"
                    />
                ) : null}
                {booking.client_note ? (
                    <ClientNoteRow label={t(isStaffView ? 'booking.note.team' : 'booking.note.mine')} text={booking.client_note} testID="booking-details-note" />
                ) : null}
            </ListGroup>

            {services.length > 1 ? (
                <Section title={t('cabinet.details.services')} testID="booking-details-services">
                    <ListGroup>
                        {services.map((item, index) => (
                            <View key={`${item.name_ru}-${index}`} style={styles.serviceRow}>
                                <Text style={styles.serviceLine}>
                                    {item.duration_min
                                        ? t('cabinet.details.serviceLine', {
                                              name: getServiceName(item, locale),
                                              minutes: item.duration_min,
                                          })
                                        : getServiceName(item, locale)}
                                </Text>
                            </View>
                        ))}
                    </ListGroup>
                </Section>
            ) : null}

            {promotion || visitPackage ? (
                <Section title={t('cabinet.details.benefit')} testID="booking-details-benefit">
                    <Card variant="plain" padding="md" style={styles.benefit}>
                        {promotion ? (
                            <View style={styles.benefitRow}>
                                <Ionicons name="pricetag-outline" size={16} color={colors.tone.promo.fg} />
                                <Text style={styles.benefitLine}>
                                    {promotionTitle
                                        ? t('cabinet.details.promotion', { title: promotionTitle })
                                        : t('cabinet.card.promotion')}
                                    {promotion.discount_percent
                                        ? ` · ${t('cabinet.details.promotionDiscount', { percent: promotion.discount_percent })}`
                                        : ''}
                                </Text>
                            </View>
                        ) : null}
                        {visitPackage ? (
                            <View style={styles.benefitRow}>
                                <Ionicons name="ticket-outline" size={16} color={colors.tone.success.fg} />
                                <Text style={styles.benefitLine} testID="booking-details-package">
                                    {prepaidPackage
                                        ? visitPackage.remaining_after != null
                                            ? t('cabinet.details.paidByPackageRemaining', { name: packageName || '—', remaining: visitPackage.remaining_after })
                                            : t('cabinet.details.paidByPackage', { name: packageName || '—' })
                                        : packageName
                                          ? t('cabinet.details.paidWithPackageNamed', { name: packageName })
                                          : t('cabinet.details.paidWithPackage')}
                                </Text>
                            </View>
                        ) : null}
                        {payable != null && payable > 0 ? (
                            <Text style={styles.total} testID="booking-details-payable">
                                {t('cabinet.details.payableOtherServices', { amount: formatPrice(payable, locale) })}
                            </Text>
                        ) : null}
                        {finalAmount != null ? (
                            <Text style={styles.total}>{t('cabinet.details.finalAmount', { amount: formatPrice(finalAmount, locale) })}</Text>
                        ) : null}
                    </Card>
                </Section>
            ) : null}

            {review && !isStaffView ? (
                <Section title={t('cabinet.review.yours', { rating: review.rating })} testID="booking-details-review">
                    <Card variant="plain" padding="md" style={styles.review}>
                        <Text style={styles.stars}>{'★'.repeat(review.rating)}{'☆'.repeat(Math.max(0, 5 - review.rating))}</Text>
                        {review.comment ? <Text style={styles.reviewText}>{review.comment}</Text> : null}
                    </Card>
                </Section>
            ) : null}

            {isStaffView && (booking.status === 'hold' || booking.status === 'confirmed') ? (
                <Notice text={t('cabinet.details.staffViewNotice')} testID="booking-staff-view-notice" />
            ) : null}
            {isStaffView && clientCard ? (
                <ListGroup inset>
                    <ListRow
                        icon="person-circle-outline"
                        title={t('clientCard.open')}
                        subtitle={clientCard.available ? t('clientCard.open.staffHint') : t('clientCard.open.noPhone')}
                        subtitleNumberOfLines={2}
                        disabled={!clientCard.available}
                        onPress={() => { if (clientCard.available) clientCard.onOpen(); }}
                        testID="booking-details-client-card"
                    />
                </ListGroup>
            ) : null}
            {isStaffView && !isOffline ? <BookingTeamActions bookingId={booking.id} startAt={booking.start_at} timezone={tz} /> : null}
            {isStaffView && !isOffline ? <BookingHistorySection bookingId={booking.id} timezone={tz} /> : null}
            {isStaffView && onManage ? (
                <ListGroup inset>
                    <ListRow icon="briefcase-outline" title={t('cabinet.details.manageInBusiness')} onPress={onManage} testID="booking-manage-in-business" />
                </ListGroup>
            ) : null}
            {startedNotice ? (
                <Notice text={t('cabinet.details.startedNotice')} testID="booking-started-notice" />
            ) : null}
            {benefitRescheduleNotice ? <Notice text={t('cabinet.details.benefitRescheduleNotice')} /> : null}

            {canReschedule || canCancel || onCalendar || showReview || showRepeat ? (
                <View style={styles.manage} testID="booking-details-manage">
                    {showReview && !review ? (
                        <Button title={t('cabinet.review.create')} onPress={onReview as () => void} size="lg" fullWidth testID="booking-details-review-action" />
                    ) : null}
                    {showRepeat ? (
                        <Button
                            title={repeatLabel ?? t('cabinet.details.repeat')}
                            onPress={onRepeat}
                            variant={showReview && !review ? 'outline' : 'primary'}
                            size="lg"
                            fullWidth
                            testID="booking-details-repeat"
                        />
                    ) : null}
                    {showReview && review ? (
                        <Button title={t('cabinet.review.edit')} onPress={onReview as () => void} variant="outline" fullWidth testID="booking-details-review-action" />
                    ) : null}
                    {onCalendar ? (
                        <Button title={t('booking.keep.calendar')} onPress={onCalendar} variant="outline" size="lg" fullWidth testID="booking-details-calendar" />
                    ) : null}
                    {canReschedule ? (
                        <Button
                            title={t('cabinet.details.reschedule')}
                            onPress={onReschedule}
                            variant="outline"
                            size="lg"
                            fullWidth
                            disabled={isCancelling}
                            testID="booking-details-reschedule"
                        />
                    ) : null}
                    {canCancel ? (
                        <Button
                            title={t('cabinet.details.cancel')}
                            onPress={onCancel}
                            variant="ghost"
                            fullWidth
                            loading={isCancelling}
                            textStyle={styles.cancelText}
                            testID="booking-details-cancel"
                        />
                    ) : null}
                </View>
            ) : null}
        </Screen>
    );
}

/** A 64-high tile under the hero: icon over a short label, on the raised fill (no colour per tile). */
function QuickAction({ icon, label, accessibilityLabel, onPress, testID }: {
    icon: IconName;
    label: string;
    accessibilityLabel?: string;
    onPress?: () => void;
    testID?: string;
}) {
    return (
        <View style={styles.quickCell}>
            <MotionPressable
                onPress={onPress}
                scale="firm"
                style={styles.quickTile}
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel ?? label}
                testID={testID}
            >
                <Ionicons name={icon} size={22} color={colors.text.primary} />
                <Text style={styles.quickLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{label}</Text>
            </MotionPressable>
        </View>
    );
}

function Notice({ text, testID }: { text: string; testID?: string }) {
    return (
        <View style={styles.notice} testID={testID}>
            <Ionicons name="information-circle-outline" size={18} color={colors.tone.info.fg} />
            <Text style={styles.noticeText}>{text}</Text>
        </View>
    );
}
