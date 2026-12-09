import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { publicReviewRating } from '@shared-client/reviewRating';

import AvailabilityStrip from '../../components/ui/AvailabilityStrip';
import EnterView from '../../components/ui/EnterView';
import MotionPressable from '../../components/ui/MotionPressable';
import { reviewRatingA11yLabel } from '../../components/ui/RatingBadge';
import SalonThumb from '../../components/ui/SalonThumb';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { formatFreeRanges, freeRanges } from '../../components/ui/availabilityStripModel';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, tabular, typeScale } from '../../constants/theme';
import { useLanguage, type Translate } from '../../i18n';
import { shortAddress } from '../../utils/address';

import { formatShortDay, type NearestBlock, type SalonRowModel } from './homeAvailability';

/** Strips animate on first render only in the first viewport (direction §6: ≤ 6 rows). */
const ANIMATED_ROWS = 6;
/** The nearest block keeps this width even at 130 % font. */
const NEAREST_MIN_WIDTH = 64;
const NEAREST_NONE_WIDTH = 96;

/** «сегодня 14:00» / «завтра 14:00» / «пт, 11 дек. 14:00» — the nearest time for screen readers. */
export function nearestWhenText(nearest: NearestBlock, t: Translate): string | null {
    if (nearest.kind !== 'time') return null;
    return `${nearestDayText(nearest, t)} ${nearest.time}`;
}

function nearestDayText(nearest: Extract<NearestBlock, { kind: 'time' }>, t: Translate): string {
    if (nearest.dayKind === 'today') return t('discovery.home.nearest.today');
    if (nearest.dayKind === 'tomorrow') return t('discovery.home.nearest.tomorrow');
    return formatShortDay(nearest.day, t.locale, { lower: true });
}

/**
 * The row's one accessible label (direction §3.3): «{name}, {rating or Новый салон}, {address},
 * {Акция}, ближайшее время {сегодня 14:00}, {Свободно 14:00–16:00, …}». The nearest block and the
 * strip are hidden from screen readers; their content is here.
 */
export function salonRowA11yLabel(row: SalonRowModel, address: string | null, t: Translate): string {
    const parts = [row.business.name, reviewRatingA11yLabel(t, row.business)];
    if (address) parts.push(address);
    if (row.hasPromotion) parts.push(t('discovery.home.promo'));
    const when = nearestWhenText(row.nearest, t);
    if (when) parts.push(t('discovery.home.nearest.a11y', { when }));
    if (row.nearest.kind === 'none') parts.push(t('discovery.home.nearest.none'));
    if (row.strip) parts.push(formatFreeRanges(freeRanges(row.strip.windowStart, row.strip.cells), t));
    return parts.join(', ');
}

/**
 * One salon on home, in search results and «Рядом» (direction C §3.3): 48 thumb, the name, a meta
 * line (★ or «Новый салон» · short address · «Акция»), the nearest free time on the right and, in the
 * «Свободно …» section, the day strip under it. The whole row is one link — no inner button.
 */
export const SalonRow = React.memo(function SalonRow({ row, index = 0, branchAddress, onOpen, animateStrip = false, testID }: {
    row: SalonRowModel;
    index?: number;
    /** The address of the branch the time belongs to; else the business address. */
    branchAddress?: string | null;
    onOpen: (row: SalonRowModel) => void;
    animateStrip?: boolean;
    testID?: string;
}) {
    const { t } = useLanguage();
    const { business } = row;
    const address = shortAddress(branchAddress ?? business.address);
    const rating = publicReviewRating(business);
    const id = testID ?? `home-salon-${business.id}`;

    const content = (
        <MotionPressable
            scale="subtle"
            onPress={() => onOpen(row)}
            accessibilityRole="link"
            accessibilityLabel={salonRowA11yLabel(row, address, t)}
            accessibilityHint={t('discovery.home.openBusinessHint')}
            style={styles.row}
            testID={id}
        >
            <View style={styles.header}>
                <SalonThumb size={48} name={business.name} coverUrl={business.cover_url} logoUrl={business.logo_url} testID={`${id}-thumb`} />
                <View style={styles.main}>
                    <Text style={styles.name} numberOfLines={2}>{business.name}</Text>
                    <Text style={styles.meta}>
                        {rating.kind === 'rated'
                            ? <Text style={styles.rating}>{`★ ${rating.label}`}</Text>
                            : t('discovery.home.newSalon')}
                        {address ? ` · ${address}` : null}
                        {row.hasPromotion ? (
                            <>
                                {' · '}
                                <Text style={styles.promo} testID={`${id}-promo`}>{t('discovery.home.promo')}</Text>
                            </>
                        ) : null}
                    </Text>
                </View>
                <NearestTime nearest={row.nearest} testID={`${id}-nearest`} />
            </View>
            {row.strip ? (
                <AvailabilityStrip
                    windowStart={row.strip.windowStart}
                    cells={row.strip.cells}
                    now={row.strip.nowMinutes}
                    decorative
                    animateOnMount={animateStrip && index < ANIMATED_ROWS}
                    style={styles.strip}
                    testID={`${id}-strip`}
                />
            ) : null}
        </MotionPressable>
    );

    return index < ANIMATED_ROWS ? <EnterView index={index}>{content}</EnterView> : content;
});

/** The nearest block on the right of a row (also the map card and map list rows, direction §5.8). */
export function NearestTime({ nearest, testID }: { nearest: NearestBlock; testID: string }) {
    const { t } = useLanguage();
    if (nearest.kind === 'unknown') return null;
    if (nearest.kind === 'none') {
        return (
            <View style={styles.noneBlock} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID={testID}>
                <Text style={styles.none} numberOfLines={2}>{t('discovery.home.nearest.none')}</Text>
            </View>
        );
    }
    return (
        <View style={styles.nearest} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden testID={testID}>
            <Text style={styles.time} numberOfLines={1}>{nearest.time}</Text>
            <Text style={[styles.when, nearest.dayKind === 'today' ? styles.whenToday : null]} numberOfLines={1}>
                {nearestDayText(nearest, t)}
            </Text>
        </View>
    );
}

/** A row while the catalogue loads: the same grid — 48 square, two lines, the right block, a strip line. */
export function SalonRowSkeleton() {
    return (
        <View style={styles.row}>
            <View style={styles.header}>
                <SkeletonBlock width={48} height={48} radius={radii.chip} />
                <View style={styles.main}>
                    <SkeletonBlock width="70%" height={16} />
                    <SkeletonBlock width="50%" height={12} />
                </View>
                <SkeletonBlock width={48} height={32} />
            </View>
            <SkeletonBlock height={10} radius={2} style={styles.strip} />
        </View>
    );
}

/** A section title of home: «Свободно сегодня», «Позже», «По запросу «…»» (with «×»). No counts. */
export function HomeSectionTitle({ title, onClear, clearLabel, testID }: {
    title: string;
    onClear?: () => void;
    clearLabel?: string;
    testID?: string;
}) {
    return (
        <View style={styles.titleRow}>
            <Text style={styles.title} accessibilityRole="header" testID={testID}>{title}</Text>
            {onClear ? (
                <Pressable
                    onPress={onClear}
                    accessibilityRole="button"
                    accessibilityLabel={clearLabel}
                    style={({ pressed }) => [styles.clear, pressed ? styles.pressed : null]}
                    testID={testID ? `${testID}-clear` : undefined}
                >
                    <Ionicons name="close" size={22} color={colors.text.secondary} />
                </Pressable>
            ) : null}
        </View>
    );
}

/** «На этот день всё занято» under the first title, with «Смотреть завтра» on «Сегодня». */
export function BookedDayNote({ onSeeTomorrow }: { onSeeTomorrow?: () => void }) {
    const { t } = useLanguage();
    return (
        <View style={styles.note} testID="home-booked-day">
            <Text style={styles.noteText}>{t('discovery.home.bookedDay')}</Text>
            {onSeeTomorrow ? (
                <Pressable
                    onPress={onSeeTomorrow}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.noteAction, pressed ? styles.pressed : null]}
                    testID="home-see-tomorrow"
                >
                    <Text style={styles.noteActionText}>{t('discovery.home.seeTomorrow')}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    row: { padding: space.md, borderRadius: radii.card, backgroundColor: colors.surface.card },
    header: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    main: { flex: 1, minWidth: 0, gap: space.xxs },
    name: { ...typeScale.bodyStrong, color: colors.text.primary },
    meta: { ...typeScale.caption, color: colors.text.secondary },
    rating: { ...tabular, color: colors.text.primary },
    promo: { color: colors.tone.promo.fg, fontWeight: '600' },
    nearest: { minWidth: NEAREST_MIN_WIDTH, alignItems: 'flex-end' },
    time: { ...typeScale.headline, ...tabular, color: colors.text.primary },
    when: { ...typeScale.label, color: colors.text.tertiary },
    whenToday: { color: colors.availability.nowText },
    noneBlock: { maxWidth: NEAREST_NONE_WIDTH },
    none: { ...typeScale.caption, color: colors.text.tertiary, textAlign: 'right' },
    strip: { marginTop: space.md },

    titleRow: { flexDirection: 'row', alignItems: 'center', minHeight: MIN_TOUCH_TARGET, gap: space.sm },
    title: { ...typeScale.headline, color: colors.text.primary, flex: 1 },
    clear: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center', marginRight: -space.md },
    pressed: { opacity: colors.interactive.pressedOpacity },

    note: { gap: space.xxs, paddingBottom: space.xs },
    noteText: { ...typeScale.body, color: colors.text.secondary },
    noteAction: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
    noteActionText: { ...typeScale.callout, fontWeight: '600', color: colors.accent.text },
});
