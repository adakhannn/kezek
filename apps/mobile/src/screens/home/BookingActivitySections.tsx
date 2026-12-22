import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { localDayAndMinutes } from '@shared-client/availability';
import { resolveBusinessTimeZone } from '@shared-client/timezone';

import MotionPressable from '../../components/ui/MotionPressable';
import SalonThumb from '../../components/ui/SalonThumb';
import Section from '../../components/ui/Section';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';
import { useLanguage, type Translate } from '../../i18n';
import { formatTime } from '../../utils/format';
import { getServiceName } from '../../utils/i18n';

import { formatShortDay } from './homeAvailability';
import type { HomeBooking, RecentPlace } from './types';

/** «ср, 9 дек. • 14:00» in the business time zone. */
export function nextVisitWhen(booking: HomeBooking, t: Translate): string {
    const tz = resolveBusinessTimeZone(booking.business?.tz);
    const local = localDayAndMinutes(booking.start_at, tz);
    const day = local ? formatShortDay(local.day, t.locale, { lower: true }) : '';
    return `${day} • ${formatTime(booking.start_at, tz)}`;
}

/**
 * The client's next visit as one compact surface row above the question (direction C §5.1):
 * «Ваша запись: ср, 9 дек. • 14:00 · Айгерим Бьюти ›». Opens the booking.
 */
export function NextVisitRow({ booking, onOpenBooking }: {
    booking: HomeBooking | null | undefined;
    onOpenBooking: (bookingId: string) => void;
}) {
    const { t } = useLanguage();
    if (!booking) return null;
    const name = booking.business?.name || t('booking.home.booking');
    const text = t('discovery.home.nextVisit', { when: nextVisitWhen(booking, t), name });
    const service = getServiceName(booking.service, t.locale);

    return (
        <MotionPressable
            scale="subtle"
            onPress={() => onOpenBooking(booking.id)}
            accessibilityRole="button"
            accessibilityLabel={[text, service].filter(Boolean).join(', ')}
            accessibilityHint={t('booking.home.openBookingHint')}
            style={styles.visit}
            testID="home-next-visit"
        >
            <Ionicons name="calendar-outline" size={20} color={colors.text.primary} />
            <Text style={styles.visitText} numberOfLines={2}>{text}</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.text.tertiary} />
        </MotionPressable>
    );
}

/** Places booked before, as one line of small cards that scrolls sideways. */
export function RecentPlacesSection({ places, onOpenPlace }: {
    places: RecentPlace[];
    onOpenPlace: (slug: string, previewName?: string) => void;
}) {
    const { t } = useLanguage();
    if (places.length === 0) return null;

    return (
        <Section title={t('discovery.home.recentTitle')}>
            <ScrollView keyboardShouldPersistTaps="handled" horizontal showsHorizontalScrollIndicator={false} style={styles.bleedRow} contentContainerStyle={styles.bleedContent}>
                {places.map((place) => (
                    <MotionPressable
                        key={place.slug}
                        scale="subtle"
                        style={styles.placeChip}
                        onPress={() => onOpenPlace(place.slug, place.name)}
                        accessibilityRole="button"
                        accessibilityLabel={t('booking.home.recentPlaceLabel', { name: place.name })}
                        accessibilityHint={t('booking.home.openBusinessHint')}
                    >
                        <SalonThumb size={48} name={place.name} />
                        <Text style={styles.placeChipText} numberOfLines={2}>{place.name}</Text>
                    </MotionPressable>
                ))}
            </ScrollView>
        </Section>
    );
}

const styles = StyleSheet.create({
    visit: {
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
    },
    visitText: { ...typeScale.callout, color: colors.text.primary, flex: 1, fontVariant: ['tabular-nums'] },

    bleedRow: { marginHorizontal: -layout.gutter, flexGrow: 0 },
    bleedContent: { paddingHorizontal: layout.gutter, gap: space.sm },
    placeChip: {
        minHeight: 64,
        maxWidth: 240,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        padding: space.sm,
        paddingRight: space.lg,
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
    },
    placeChipText: { ...typeScale.callout, color: colors.text.primary, flexShrink: 1 },
});
