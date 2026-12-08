import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';

import ActionBar from '../../components/ui/ActionBar';
import EnterView from '../../components/ui/EnterView';
import MotionPressable from '../../components/ui/MotionPressable';
import RibbonProgress from '../../components/ui/RibbonProgress';
import Screen from '../../components/ui/Screen';
import { SkeletonList } from '../../components/ui/Skeleton';
import { selectCheckAnimation } from '../../components/ui/motionPresets';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';
import { useBooking } from '../../contexts/BookingContext';
import { useLanguage } from '../../i18n';
import { selectionHaptic } from '../../lib/haptics';
import { BOOKING_STEP_TITLES, bookingStepPosition, type BookingStepKey } from './bookingFlowNavigation';

/*
 * The frame of every booking step (direction C §5.3): the header (back, step title, «×») is the
 * navigator's; under it the 3 dp ribbon progress line (3 steps), then one context line (salon · branch), the
 * step's content, and — only on steps that need it — a footer with the summary and one primary
 * button. There is no footer «Назад»: the header back is the one way back.
 */

type StepAction = {
    title: string;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
    accessibilityHint?: string;
    testID?: string;
};

export function BookingStepScreen({
    step,
    children,
    next,
    summary,
    keyboard,
    contextName,
    contextDetail,
    footer,
    testID,
}: {
    step: BookingStepKey;
    children: ReactNode;
    /** The primary action of the step (Дальше / Записаться); no footer without it. */
    next?: StepAction;
    /** A footer of its own instead of `next` (the time step's SummaryBar). */
    footer?: ReactNode;
    /** The line above the button (the chosen services, the chosen time). */
    summary?: ReactNode;
    keyboard?: boolean;
    /** The salon's name before the flow has loaded it (the list's name). */
    contextName?: string | null;
    /** Replaces the branch in the context line. */
    contextDetail?: string | null;
    testID?: string;
}) {
    const { t } = useLanguage();
    const { bookingData } = useBooking();
    const singleBranch = bookingData.branches.length === 1;
    const { current, total } = bookingStepPosition(step);
    const title = t(BOOKING_STEP_TITLES[step]);
    const branch = bookingData.branches.find((item) => item.id === bookingData.branchId);
    const detail = contextDetail !== undefined
        ? contextDetail
        : step !== 'branch' && !singleBranch ? branch?.name ?? null : null;
    return (
        <View style={styles.page} testID={testID}>
            <RibbonProgress
                step={current}
                total={total}
                label={t('booking.progress.label', { current, total, title })}
                testID="booking-progress"
            />
            <Screen
                keyboard={keyboard}
                footer={footer ?? (next ? <ActionBar primary={next}>{summary}</ActionBar> : undefined)}
            >
                <BookingContextLine name={contextName ?? bookingData.business?.name} detail={detail} />
                <EnterView style={styles.content}>{children}</EnterView>
            </Screen>
        </View>
    );
}

/** The salon (and branch) the client books with: one muted line, never a second title. */
export function BookingContextLine({ name, detail }: { name?: string | null; detail?: string | null }) {
    if (!name) return null;
    return (
        <View style={styles.context} testID="booking-context">
            <Text style={styles.contextText} numberOfLines={1}>
                {name}
                {detail ? <Text style={styles.contextDetail}>{` · ${detail}`}</Text> : null}
            </Text>
        </View>
    );
}

/** A step that is still loading: the list it will show, as a skeleton. */
export function BookingStepSkeleton({ rows = 4, avatar = false, label }: { rows?: number; avatar?: boolean; label: string }) {
    return (
        <View accessibilityLabel={label}>
            <SkeletonList rows={rows} avatar={avatar} />
        </View>
    );
}

/** The footer summary of a step: one line, e.g. «2 услуги · 90 мин · 600 сом». */
export function BookingSummary({ text, testID }: { text: string; testID?: string }) {
    return (
        <Text style={styles.summary} numberOfLines={2} accessibilityLiveRegion="polite" testID={testID}>
            {text}
        </Text>
    );
}

/**
 * One option of a step inside a ListGroup: a leading element (an avatar, an icon), the title and
 * its details, a value on the right (a price), and the one selection style of the flow — an accent
 * check for a single choice, a filled checkbox for several.
 */
export function BookingOptionRow({
    title,
    subtitle,
    value,
    valueHint,
    leading,
    selected,
    multiple = false,
    onPress,
    accessibilityLabel,
    accessibilityHint,
    footer,
    testID,
}: {
    title: string;
    subtitle?: string | null;
    value?: string | null;
    valueHint?: string | null;
    leading?: ReactNode;
    selected: boolean;
    multiple?: boolean;
    onPress: () => void;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    /** An element under the text (a rating). */
    footer?: ReactNode;
    testID?: string;
}) {
    return (
        <MotionPressable
            onPress={() => {
                selectionHaptic();
                onPress();
            }}
            scale="subtle"
            accessibilityRole={multiple ? 'checkbox' : 'radio'}
            accessibilityState={multiple ? { checked: selected } : { selected, checked: selected }}
            accessibilityLabel={accessibilityLabel ?? [title, subtitle, value].filter(Boolean).join(', ')}
            accessibilityHint={accessibilityHint}
            style={styles.option}
            testID={testID}
        >
            {leading}
            <View style={styles.optionBody}>
                <Text style={styles.optionTitle} numberOfLines={2}>{title}</Text>
                {subtitle ? <Text style={styles.optionSubtitle} numberOfLines={2}>{subtitle}</Text> : null}
                {footer}
            </View>
            {value || valueHint ? (
                <View style={styles.optionValueWrap}>
                    {value ? <Text style={styles.optionValue}>{value}</Text> : null}
                    {valueHint ? <Text style={styles.optionSubtitle}>{valueHint}</Text> : null}
                </View>
            ) : null}
            <SelectionMark selected={selected} multiple={multiple} />
        </MotionPressable>
    );
}

function SelectionMark({ selected, multiple }: { selected: boolean; multiple: boolean }) {
    const reduceMotion = useReducedMotion();
    if (multiple) {
        return (
            <View style={[styles.box, selected ? styles.boxChecked : null]}>
                {selected ? <Ionicons name="checkmark" size={16} color={colors.accent.onFill} /> : null}
            </View>
        );
    }
    return (
        <View style={styles.check}>
            {selected ? (
                <Animated.View entering={selectCheckAnimation(reduceMotion)}>
                    <Ionicons name="checkmark-circle" size={24} color={colors.accent.text} />
                </Animated.View>
            ) : null}
        </View>
    );
}

export const bookingStepStyles = StyleSheet.create({
    emptyActions: { width: '100%', gap: space.sm },
    banner: { marginBottom: 0 },
});

const styles = StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.surface.page },
    content: { gap: layout.sectionGap },
    context: { marginBottom: -space.sm },
    contextText: { ...typeScale.caption, color: colors.text.secondary },
    contextDetail: { color: colors.text.secondary },
    summary: { ...typeScale.callout, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    option: {
        minHeight: Math.max(MIN_TOUCH_TARGET, 56),
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
    },
    optionBody: { flex: 1, minWidth: 0, gap: space.xxs, alignItems: 'flex-start' },
    optionTitle: { ...typeScale.bodyStrong, color: colors.text.primary },
    optionSubtitle: { ...typeScale.caption, color: colors.text.secondary },
    optionValueWrap: { alignItems: 'flex-end', gap: space.xxs, maxWidth: '40%' },
    optionValue: { ...typeScale.bodyStrong, color: colors.text.primary, textAlign: 'right', fontVariant: ['tabular-nums'] },
    box: {
        width: 24,
        height: 24,
        borderRadius: radii.xs,
        borderWidth: 2,
        borderColor: colors.border.strong,
        alignItems: 'center',
        justifyContent: 'center',
    },
    boxChecked: { backgroundColor: colors.accent.fill, borderColor: colors.accent.fill },
    check: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
});
