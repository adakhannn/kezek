import { Ionicons } from '@expo/vector-icons';
import { closedDayText, closureSentences, readClosedDay } from '@shared-client/branchClosures';
import { addCalendarDays } from '@shared-client/homePlates';
import { publicReviewRating } from '@shared-client/reviewRating';
import { useState, type ReactNode } from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import AvailabilityStrip from '../../../components/ui/AvailabilityStrip';
import MotionPressable from '../../../components/ui/MotionPressable';
import SalonThumb from '../../../components/ui/SalonThumb';
import { SkeletonBlock } from '../../../components/ui/Skeleton';
import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';
import { selectionHaptic } from '../../../lib/haptics';
import { reviewCountText } from '../../../lib/ratingText';
import { shortAddress } from '../../../utils/address';
import { formatStaffName } from '../../../utils/i18n';
import { formatShortDay } from '../../home/homeAvailability';
import type { BusinessPageBranch, BusinessPageBusiness } from '../businessPageModel';
import { nearestStart, panelStrip, type SalonBranchAvailability } from './salonAvailability';
import { openingStateText, type OpeningState } from './salonModel';
import { salonStyles as styles } from './salonStyles';

/**
 * The salon's identity (direction C §5.2, no card): the 72 thumb (cover crop, logo or one-letter
 * monogram), the name in `title` (two lines) and one meta line — «★ 4,8 · 37 отзывов» or «Новый салон»,
 * then today's opening state of the selected branch when package S knows it. With a cover the thumb
 * opens the photo full-screen.
 */
export function SalonIdentity({ business, opening, closed = null, onHours, action }: {
    business: BusinessPageBusiness;
    opening: OpeningState | null;
    /** «Филиал закрыт по 10 янв. включительно»: comes before the usual hours. */
    closed?: string | null;
    /** To the hours of the whole week in «Филиалы»: a tap on the opening line. */
    onHours?: () => void;
    /** On the right of the name: the favorites heart. */
    action?: ReactNode;
}) {
    const { t } = useLanguage();
    const [photoOpen, setPhotoOpen] = useState(false);
    const rating = publicReviewRating(business);
    const ratingText = rating.kind === 'new'
        ? t('discovery.business.newSalon')
        : t('discovery.business.ratingLine', { value: rating.label, reviews: reviewCountText(t, rating.count) });
    const openingText = closed ?? (opening ? openingStateText(opening, t) : null);
    const cover = business.cover_url || null;

    return (
        <View style={styles.identity} testID="business-identity">
            <SalonThumb
                size={72}
                name={business.name}
                coverUrl={cover}
                logoUrl={business.logo_url}
                onPress={cover ? () => setPhotoOpen(true) : undefined}
                accessibilityLabel={cover ? t('discovery.salon.photo') : undefined}
                testID="business-thumb"
            />
            <View style={styles.identityText}>
                <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>{business.name}</Text>
                <Text style={styles.meta} testID="business-meta">
                    {ratingText}
                    {openingText ? ' · ' : null}
                    {openingText ? <Text onPress={onHours} accessibilityRole={onHours ? 'link' : undefined} style={onHours ? styles.metaLink : null} testID="business-opening">{openingText}</Text> : null}
                </Text>
            </View>
            {action}
            {cover ? <PhotoViewer uri={cover} visible={photoOpen} onClose={() => setPhotoOpen(false)} /> : null}
        </View>
    );
}

/** The salon photo full-screen on the scrim; «×» or back closes it. */
function PhotoViewer({ uri, visible, onClose }: { uri: string; visible: boolean; onClose: () => void }) {
    const { t } = useLanguage();
    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
            <View style={styles.photoBackdrop} testID="business-photo">
                <Image source={{ uri }} style={styles.photo} resizeMode="contain" accessibilityLabel={t('discovery.salon.photo')} />
                <Pressable
                    onPress={onClose}
                    accessibilityRole="button"
                    accessibilityLabel={t('discovery.salon.photoClose')}
                    style={styles.photoClose}
                    testID="business-photo-close"
                >
                    <Ionicons name="close" size={22} color={colors.text.primary} />
                </Pressable>
            </View>
        </Modal>
    );
}

/**
 * The branch switch (only with two branches or more): segments with the branch names for 2–3
 * branches, a chip row for 4+, and the short address of the chosen one under it. One radiogroup.
 */
export function BranchSwitch({ branches, value, onChange }: {
    branches: readonly BusinessPageBranch[];
    value: string;
    onChange: (branchId: string) => void;
}) {
    const { t, locale } = useLanguage();
    if (branches.length < 2) return null;
    const chosen = branches.find((branch) => branch.id === value);
    const address = shortAddress(chosen?.address ?? null);
    const chips = branches.length > 3;
    return (
        <View style={styles.branchSwitch} testID="business-branch-switch">
            <View
                style={chips ? switchStyles.chipRow : switchStyles.track}
                accessibilityRole="radiogroup"
                accessibilityLabel={t('discovery.salon.branchSwitch')}
            >
                {branches.map((branch) => {
                    const selected = branch.id === value;
                    const name = formatStaffName(branch.name, locale);
                    return (
                        <Pressable
                            key={branch.id}
                            onPress={() => {
                                if (selected) return;
                                selectionHaptic();
                                onChange(branch.id);
                            }}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: selected, selected }}
                            accessibilityLabel={name}
                            hitSlop={{ top: 3, bottom: 3 }}
                            style={[
                                chips ? switchStyles.chip : switchStyles.segment,
                                selected ? (chips ? switchStyles.chipSelected : switchStyles.segmentSelected) : null,
                            ]}
                            testID={`business-branch-option-${branch.id}`}
                        >
                            <Text
                                style={[switchStyles.label, selected ? (chips ? switchStyles.chipLabelSelected : switchStyles.labelSelected) : null]}
                                numberOfLines={1}
                                adjustsFontSizeToFit={!chips}
                                minimumFontScale={0.8}
                            >
                                {name}
                            </Text>
                        </Pressable>
                    );
                })}
            </View>
            {address ? <Text style={styles.branchAddress} numberOfLines={1}>{address}</Text> : null}
        </View>
    );
}

/** The day word of the panel: «Сегодня», «Завтра» or «Пт, 11 дек.». */
function dayWord(day: string, today: string, locale: ReturnType<typeof useLanguage>['locale'], t: ReturnType<typeof useLanguage>['t']) {
    if (day === today) return t('home.day.today');
    if (day === addCalendarDays(today, 1)) return t('home.day.tomorrow');
    return formatShortDay(day, locale);
}

/**
 * The availability panel (direction C §5.2): «Сегодня · свободное время» with the scope on the right
 * («все мастера» → «для выбранных услуг» once services are ticked), the big strip with its axis and
 * the visible text alternative. No free time that day: «Сегодня мест нет» and the text action
 * «ближайшее: завтра, 10:00» that moves the panel to that day; nothing in 14 days: «На 2 недели
 * вперёд мест нет». Loading: a skeleton of the same shape; failed: a line with «Повторить» (the
 * services still work) — a failure never reads as «мест нет».
 */
export function AvailabilityPanel({ day, today, scope, query, onRetry, onPickDay, animate }: {
    day: string;
    today: string;
    onPickDay: (day: string) => void;
    /** The right-hand caption. */
    scope: string;
    query: { data?: SalonBranchAvailability; isLoading: boolean; isError: boolean };
    onRetry: () => void;
    /** Fill the strip on its first appearance only. */
    animate: boolean;
}) {
    const { t, locale } = useLanguage();
    const word = dayWord(day, today, locale, t);
    let body: ReactNode;
    if (query.isLoading) {
        body = (
            <View style={switchStyles.panelLoading} testID="business-panel-loading">
                <SkeletonBlock height={28} radius={4} />
                <SkeletonBlock width="70%" height={14} />
            </View>
        );
    } else if (query.isError || !query.data) {
        body = (
            <View style={styles.panelError} testID="business-panel-error">
                <Text style={styles.panelText}>{t('discovery.salon.panel.error')}</Text>
                <MotionPressable onPress={onRetry} accessibilityRole="button" accessibilityLabel={t('discovery.business.retry')} style={styles.textAction}>
                    <Text style={styles.textActionLabel}>{t('discovery.business.retry')}</Text>
                </MotionPressable>
            </View>
        );
    } else {
        const strip = panelStrip(query.data, day, today);
        const free = strip?.cells.some(Boolean) ?? false;
        if (strip && free) {
            body = (
                <AvailabilityStrip
                    size="big"
                    windowStart={strip.windowStart}
                    cells={strip.cells}
                    now={strip.nowMinutes}
                    showText
                    animateOnMount={animate}
                    testID="business-panel-strip"
                />
            );
        } else {
            const nearest = nearestStart(query.data);
            const nearestText = nearest
                ? `${nearest.day === today
                    ? t('home.row.today')
                    : nearest.day === addCalendarDays(today, 1)
                        ? t('home.row.tomorrow')
                        : formatShortDay(nearest.day, locale, { lower: true })}, ${nearest.time}`
                : null;
            const label = nearestText ? t('discovery.salon.panel.nearestAction', { nearest: nearestText }) : null;
            const closed = readClosedDay(query.data.branch.closure);
            const closedText = closed ? closureSentences(closedDayText(closed, day, today, locale, t), closed.note) : null;
            body = nearest && label ? (
                <View style={styles.panelError} testID="business-panel-none">
                    <Text style={styles.panelText}>{closedText ?? t('discovery.salon.panel.none', { day: word })}</Text>
                    {/* Moves the panel to that day; it does not open the flow (as W3). */}
                    <MotionPressable
                        onPress={() => onPickDay(nearest.day)}
                        accessibilityRole="button"
                        accessibilityLabel={label}
                        style={styles.textAction}
                        testID="business-panel-nearest"
                    >
                        <Text style={styles.textActionLabel}>{label}</Text>
                    </MotionPressable>
                </View>
            ) : (
                <Text style={styles.panelText} testID="business-panel-none">{closedText ?? t('discovery.salon.panel.noneTwoWeeks')}</Text>
            );
        }
    }

    return (
        <View style={styles.panel} testID="business-panel">
            <View style={styles.panelHeader}>
                <Text style={styles.panelTitle}>
                    <Text style={styles.panelDay}>{word}</Text>
                    {` · ${t('discovery.salon.panel.freeTime')}`}
                </Text>
                <Text style={styles.panelScope} numberOfLines={1} testID="business-panel-scope">{scope}</Text>
            </View>
            <View style={switchStyles.panelBody} testID="business-panel-body">{body}</View>
        </View>
    );
}

/** The first promotion of the branch in magenta; «Все акции» opens the promotions page. */
export function PromotionLine({ title, more, onOpen }: { title: string; more: boolean; onOpen?: () => void }) {
    const { t } = useLanguage();
    return (
        <MotionPressable
            onPress={onOpen}
            disabled={!onOpen}
            accessibilityRole={onOpen ? 'link' : 'text'}
            accessibilityLabel={[title, more ? t('discovery.business.allPromotions') : null].filter(Boolean).join(', ')}
            style={styles.promoLine}
            testID="business-promo-line"
        >
            <Ionicons name="pricetag-outline" size={20} color={colors.tone.promo.fg} />
            <Text style={styles.promoText} numberOfLines={2}>{title}</Text>
            {more ? <Text style={styles.textActionLabel}>{t('discovery.business.allPromotions')}</Text> : null}
        </MotionPressable>
    );
}

/**
 * The height of the big strip with the sentence under it: 28, the axis 4 + 14, the text 8 + 22. An answer takes it,
 * the placeholder too: the services under the panel stay where they are when the times come. A sentence of two lines
 * and a closed day with a note need more (docs/BUGS.md, W-011).
 */
const PANEL_BODY_HEIGHT = 76;

const switchStyles = StyleSheet.create({
    track: {
        flexDirection: 'row',
        padding: 2,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        backgroundColor: colors.surface.card,
    },
    segment: { flex: 1, minHeight: 38, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.sm },
    segmentSelected: { backgroundColor: colors.surface.page, borderWidth: 1, borderColor: colors.border.light },
    label: { ...typeScale.callout, color: colors.text.secondary },
    labelSelected: { color: colors.text.primary },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: { minHeight: 36, paddingHorizontal: space.md, borderRadius: radii.chip, borderWidth: 1, borderColor: colors.border.light, justifyContent: 'center' },
    chipSelected: { backgroundColor: colors.selected.fill, borderColor: colors.selected.fill },
    chipLabelSelected: { color: colors.selected.onFill, fontWeight: '600' },
    panelBody: { minHeight: PANEL_BODY_HEIGHT, justifyContent: 'center' },
    // The bar and the line stand where the strip and its text will.
    panelLoading: { height: PANEL_BODY_HEIGHT, justifyContent: 'space-between', paddingBottom: space.xs },
});
