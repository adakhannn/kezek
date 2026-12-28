import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';

import { CLIENT_NOTE_MAX, PERSON_NAME_MAX } from '@core-domain/booking';
import { resolveBusinessTimeZone } from '@shared-client/timezone';
import Avatar from '../../components/ui/Avatar';
import FeedbackBanner from '../../components/ui/FeedbackBanner';
import Input from '../../components/ui/Input';
import MotionPressable from '../../components/ui/MotionPressable';
import OfflineBanner from '../../components/ui/OfflineBanner';
import PhoneField from '../../components/ui/PhoneField';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { translatePlural, useLanguage } from '../../i18n';
import { RootStackParamList } from '../../navigation/types';
import { shortAddress } from '../../utils/address';
import { getServiceName } from '../../utils/i18n';
import { formatBookingWhen } from './bookingFormat';
import { BookingStepScreen, bookingStepStyles } from './BookingStepLayout';
import { useBookingStep6Confirm } from './useBookingStep6Confirm';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

/**
 * «Проверка» (direction C §5.4): the summary is the confirmation — when, services, master, where,
 * each with «Изменить» (§4.3): Когда → «Время»; Услуга → the salon page with the services ticked;
 * Мастер / Где → «Время» with the master / branch sheet open. The client may add a wish. Then the price and how it is paid.
 * «Записаться» creates the booking; «Вы записаны» follows (BookingDoneScreen). Times are in the
 * business's own zone (businesses.tz, ARCH-11).
 */
export default function BookingStep6Confirm() {
    const navigation = useNavigation<NavigationProp>();
    const {
        bookingData,
        selectedServices,
        totalDurationMin,
        selectedStaff,
        isAnyStaff,
        priceLabel,
        priceIsRange,
        promotionNotes,
        visitor,
        changeVisitor,
        phone,
        phoneInput,
        note,
        changeNote,
        handleCreateBooking,
        isOffline,
        isPending,
        isSignedOut,
        signIn,
    } = useBookingStep6Confirm(navigation);
    const { t } = useLanguage();
    const tz = resolveBusinessTimeZone(bookingData.business?.tz);
    const selectedBranch = bookingData.branches.find((branch) => branch.id === bookingData.branchId);
    const severalBranches = bookingData.branches.length > 1;
    const isMultiple = selectedServices.length > 1;
    const blocked = isPending || !bookingData.selectedSlot || isOffline;
    const slug = bookingData.business?.slug;
    const changeServices = () => {
        if (!slug) return;
        navigation.popTo('Business', {
            slug,
            previewName: bookingData.business?.name,
            ...(bookingData.branchId ? { branch: bookingData.branchId } : {}),
            service: bookingData.serviceIds,
            ...(selectedStaff && !isAnyStaff ? { staff: selectedStaff.id } : {}),
            ...(bookingData.selectedDate ? { day: bookingData.selectedDate } : {}),
        });
    };

    // The account state decides the action: book (signed in) or sign in first (C1). A guest booking
    // needs the website's captcha, which the app cannot show.
    const next = isSignedOut === true
        ? { title: t('booking.signIn.cta'), onPress: signIn, testID: 'booking-sign-in' }
        : isSignedOut === false
            ? { title: t('booking.book'), onPress: handleCreateBooking, loading: isPending, disabled: blocked, testID: 'booking-book' }
            : undefined;

    const when = bookingData.selectedDate
        ? formatBookingWhen(bookingData.selectedDate, bookingData.selectedSlot, tz, t.locale)
        : null;
    const where = [
        [bookingData.business?.name, severalBranches ? selectedBranch?.name : null].filter(Boolean).join(' · '),
        shortAddress(selectedBranch?.address),
    ];

    return (
        // A new account state starts the step at the top (the sign-in note above the button goes away).
        <BookingStepScreen key={isSignedOut ? 'signed-out' : 'signed-in'} step="review" next={next} contextDetail={null} keyboard>
            {isOffline ? (
                <OfflineBanner message={t('booking.step6.offline')} style={bookingStepStyles.banner} />
            ) : null}

            <View style={styles.card} testID="booking-review">
                <ReviewRow
                    icon="calendar-outline"
                    label={t('booking.review.when')}
                    onChange={() => navigation.popTo('BookingStep5Time')}
                    testID="booking-review-when"
                >
                    {when ? <Text style={styles.when}>{when}</Text> : null}
                </ReviewRow>
                <ReviewRow
                    icon="cut-outline"
                    label={isMultiple ? t('booking.review.services') : t('booking.review.service')}
                    onChange={changeServices}
                    testID="booking-review-service"
                >
                    {selectedServices.map((service) => (
                        <Text key={service.id} style={styles.value}>{getServiceName(service, t.locale)}</Text>
                    ))}
                    {totalDurationMin > 0 ? (
                        <Text style={styles.hint}>{translatePlural(t, 'booking.duration.minutesLong', totalDurationMin)}</Text>
                    ) : null}
                </ReviewRow>
                <ReviewRow
                    icon="person-outline"
                    label={t('booking.review.master')}
                    onChange={() => navigation.popTo('BookingStep5Time', { sheet: 'master' })}
                    testID="booking-review-master"
                >
                    {selectedStaff ? (
                        <View style={styles.master}>
                            <Avatar name={selectedStaff.full_name} uri={selectedStaff.avatar_url} size={32} />
                            <Text style={[styles.value, styles.flex]}>{selectedStaff.full_name}</Text>
                        </View>
                    ) : null}
                    {isAnyStaff ? <Text style={styles.hint}>{t('booking.step6.anyMasterAssigned')}</Text> : null}
                </ReviewRow>
                <ReviewRow
                    icon="location-outline"
                    label={t('booking.review.where')}
                    // One branch: nothing to change here.
                    onChange={severalBranches ? () => navigation.popTo('BookingStep5Time', { sheet: 'branch' }) : undefined}
                    last={isSignedOut !== false}
                    testID="booking-review-where"
                >
                    {where[0] ? <Text style={styles.value}>{where[0]}</Text> : null}
                    {where[1] ? <Text style={styles.hint}>{where[1]}</Text> : null}
                </ReviewRow>
                {isSignedOut === false ? (
                    <ReviewRow
                        icon="people-outline"
                        label={t('booking.review.visitor')}
                        onChange={() => changeVisitor(visitor ? null : '')}
                        changeText={visitor ? t('booking.review.visitorMe') : t('booking.review.visitorSomeone')}
                        changeLabel={visitor ? t('booking.review.visitorMe') : t('booking.review.visitorOtherLabel')}
                        last
                        testID="booking-review-visitor"
                    >
                        <Text style={styles.value}>{visitor ? t('booking.review.visitorSomeone') : t('booking.review.visitorYou')}</Text>
                    </ReviewRow>
                ) : null}
                {isSignedOut === false && visitor ? (
                    <Input
                        label={t('booking.review.visitorName')}
                        accessibilityLabel={t('booking.review.visitorName')}
                        value={visitor.name}
                        onChangeText={changeVisitor}
                        error={visitor.error ?? undefined}
                        helperText={t('booking.review.visitorHint')}
                        maxLength={PERSON_NAME_MAX}
                        autoCapitalize="words"
                        autoComplete="off"
                        autoFocus={visitor.name === ''}
                        containerStyle={styles.visitor}
                        testID="booking-visitor-name"
                    />
                ) : null}
                {isSignedOut === false && phone ? (
                    <PhoneField
                        ref={phoneInput}
                        label={t('booking.review.phone')}
                        value={phone.value}
                        onChangeText={phone.onChange}
                        error={phone.error ?? undefined}
                        hint={t('booking.review.phoneHint')}
                        containerStyle={styles.phone}
                        testID="booking-client-phone"
                    />
                ) : null}
                <ReviewRow
                    icon="chatbubble-ellipses-outline"
                    label={t('booking.review.note')}
                    onChange={() => changeNote(note === null ? '' : null)}
                    changeText={note === null ? t('booking.review.noteAdd') : t('booking.review.noteRemove')}
                    changeLabel={note === null ? t('booking.review.noteAddLabel') : t('booking.review.noteRemoveLabel')}
                    dividerAbove
                    last
                    testID="booking-review-note"
                >
                    <Text style={styles.hint}>{note === null ? t('booking.review.noteNone') : t('booking.review.noteHint')}</Text>
                </ReviewRow>
                {note === null ? null : (
                    <Input
                        accessibilityLabel={t('booking.review.note')}
                        accessibilityHint={t('booking.review.noteHint')}
                        value={note}
                        onChangeText={changeNote}
                        placeholder={t('booking.review.notePlaceholder')}
                        maxLength={CLIENT_NOTE_MAX}
                        multiline
                        autoFocus={note === ''}
                        containerStyle={styles.note}
                        testID="booking-client-note"
                    />
                )}
            </View>

            <View style={styles.price}>
                {priceLabel ? (
                    <View style={styles.priceRow} accessible accessibilityLabel={`${t('booking.review.price')}: ${priceLabel}`}>
                        <Text style={styles.priceLabel}>{t('booking.review.price')}</Text>
                        <Text style={styles.priceValue}>{priceLabel}</Text>
                    </View>
                ) : null}
                <Text style={styles.hint}>
                    {[t('booking.review.payAtSalon'), priceIsRange ? t('booking.review.priceRange') : null].filter(Boolean).join('. ')}
                </Text>
                {isSignedOut === false ? <Text style={styles.hint}>{t('booking.review.changeable')}</Text> : null}
            </View>

            {promotionNotes.length > 0 ? (
                // R9: an offer with its conditions, not a promise: info style, the rules, and for a
                // signed-out person also the reminder to sign in (N8: the same block as the website's).
                <FeedbackBanner
                    variant="info"
                    title={t('promotion.confirm.title')}
                    message={[
                        promotionNotes.map((note) => `• ${note}`).join('\n'),
                        t('promotion.confirm.note'),
                        ...(isSignedOut ? [t('promotion.confirm.guest')] : []),
                    ].join('\n\n')}
                    style={bookingStepStyles.banner}
                />
            ) : null}

            {isSignedOut ? (
                <FeedbackBanner
                    variant="info"
                    title={t('booking.signIn.title')}
                    message={t('booking.signIn.message')}
                    style={bookingStepStyles.banner}
                />
            ) : null}
        </BookingStepScreen>
    );
}

function ReviewRow({ icon, label, onChange, changeText, changeLabel, dividerAbove = false, last = false, children, testID }: {
    icon: keyof typeof Ionicons.glyphMap;
    label: string;
    onChange?: () => void;
    /** Another action than «Изменить», with its spoken name. */
    changeText?: string;
    changeLabel?: string;
    /** What stands above has no line of its own under it (a field, a last row). */
    dividerAbove?: boolean;
    last?: boolean;
    children: ReactNode;
    testID?: string;
}) {
    const { t } = useLanguage();
    return (
        <View style={[styles.row, dividerAbove ? styles.rowDividerAbove : null, last ? null : styles.rowDivider]} testID={testID}>
            <Ionicons name={icon} size={20} color={colors.text.secondary} style={styles.icon} accessible={false} importantForAccessibility="no" />
            <View style={styles.body}>
                <Text style={styles.label}>{label}</Text>
                {children}
            </View>
            {onChange ? (
                <MotionPressable
                    onPress={onChange}
                    scale="subtle"
                    accessibilityRole="button"
                    accessibilityLabel={changeLabel ?? t('booking.review.changeLabel', { item: label })}
                    style={styles.change}
                    testID={testID ? `${testID}-change` : undefined}
                >
                    <Text style={styles.changeText}>{changeText ?? t('booking.review.change')}</Text>
                </MotionPressable>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    card: {
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
        paddingHorizontal: space.lg,
    },
    row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.md },
    rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border.subtle },
    rowDividerAbove: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.subtle },
    icon: { marginTop: 2 },
    body: { flex: 1, minWidth: 0, gap: space.xxs },
    label: { ...typeScale.caption, color: colors.text.secondary },
    when: { ...typeScale.time, color: colors.text.primary },
    value: { ...typeScale.bodyStrong, color: colors.text.primary },
    hint: { ...typeScale.caption, color: colors.text.secondary },
    master: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    flex: { flex: 1, minWidth: 0 },
    change: {
        minHeight: MIN_TOUCH_TARGET,
        minWidth: MIN_TOUCH_TARGET,
        marginVertical: -space.sm,
        marginRight: -space.sm,
        paddingHorizontal: space.sm,
        alignItems: 'center',
        justifyContent: 'center',
    },
    changeText: { ...typeScale.callout, fontWeight: '600', color: colors.accent.text },
    visitor: { paddingBottom: space.md },
    phone: { marginBottom: 0, paddingBottom: space.lg },
    note: { marginBottom: 0, paddingBottom: space.lg },
    price: { gap: space.xs },
    priceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: space.md },
    priceLabel: { ...typeScale.body, color: colors.text.secondary },
    priceValue: { ...typeScale.bodyStrong, color: colors.text.primary, fontVariant: ['tabular-nums'], flexShrink: 1, textAlign: 'right' },
});
