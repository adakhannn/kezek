import { StyleSheet } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { layout, radii, space, tabular, typeScale } from '../../constants/theme';

/**
 * «Живые таблички» (direction §5.1): the sizes that are not steps of the app's scale, and the shapes several signs share. The rest of a
 * sign is styled where it is drawn.
 */
export const HOME = {
    /** Between two plates; the ropes are seen in it. */
    gap: 14,
    ropeWidth: 3,
    /** From the edge of a plate to its rope. */
    ropeInset: 38,
    plateRadius: 18,
    signRadius: 22,
    /** The search field and the map button. */
    controlHeight: 52,
    controlRadius: 14,
    /** How far the day sign stands over the edge of the front. */
    dayLift: 28,
    front: { top: 14, bottom: 48 },
    picture: 44,
    timeWidth: 98,
    timeHeight: 56,
} as const;

export const styles = StyleSheet.create({
    headerActions: { flexDirection: 'row', alignItems: 'center', paddingRight: space.xs },
    /** The last of them ends where the plates end. */
    headerLast: { paddingRight: space.md },
    headerSignIn: {
        minHeight: MIN_TOUCH_TARGET,
        minWidth: MIN_TOUCH_TARGET,
        justifyContent: 'center',
        paddingHorizontal: space.md,
    },
    headerSignInText: { ...typeScale.callout, fontWeight: '600', color: colors.home.onFront },
    pressed: { opacity: colors.interactive.pressedOpacity },
});

/** One plate: a picture, what it says, and the box on the right. */
export const plateStyles = StyleSheet.create({
    plate: {
        minHeight: 88,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        padding: 14,
        borderRadius: HOME.plateRadius,
        backgroundColor: colors.surface.card,
    },
    picture: {
        width: HOME.picture,
        height: HOME.picture,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radii.md,
        overflow: 'hidden',
        backgroundColor: colors.availability.freeSoft,
    },
    about: { flex: 1, minWidth: 0 },
    small: { ...typeScale.caption, color: colors.text.secondary },
    name: { ...typeScale.headline, color: colors.text.primary },

    time: {
        minWidth: HOME.timeWidth,
        minHeight: HOME.timeHeight,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: radii.md,
        backgroundColor: colors.accent.fill,
    },
    /** Another day than the chosen one, an unknown time, «Отправить». */
    timeQuiet: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border.light },
    timeStart: { ...typeScale.headline, fontSize: 18, ...tabular, color: colors.accent.onFill },
    timeWord: { ...typeScale.label, color: colors.accent.onFill, textAlign: 'center' },
    /** A lone word, without a time over it. */
    timeLone: { ...typeScale.callout, lineHeight: 18, fontWeight: '600', color: colors.text.primary, textAlign: 'center' },
    quietText: { color: colors.text.primary },
    timeNone: { maxWidth: HOME.timeWidth, minWidth: 0, paddingHorizontal: 0, backgroundColor: 'transparent' },
    noneText: { ...typeScale.label, color: colors.text.tertiary, textAlign: 'center' },
});

/** A plate with words instead of a place: a note, a message, what the chat has found. */
export const messageStyles = StyleSheet.create({
    note: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: HOME.controlRadius, backgroundColor: colors.surface.card },
    noteText: { ...typeScale.callout, fontWeight: '400', color: colors.text.secondary },
    message: { padding: space.xl, borderRadius: HOME.plateRadius, backgroundColor: colors.surface.card },
    title: { ...typeScale.headline, color: colors.text.primary },
    text: { ...typeScale.body, marginTop: space.xs, color: colors.text.secondary },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: 14 },
});

export const boardStyles = StyleSheet.create({
    /** A plate on its ropes: their pieces fill the gap above it. */
    hanging: { marginHorizontal: layout.gutter, paddingTop: HOME.gap },
    dimmed: { opacity: 0.6 },
    rope: {
        position: 'absolute',
        top: 0,
        width: HOME.ropeWidth,
        // Under the edge of the plate, so that a pressed one does not come off its ropes.
        height: HOME.gap + 2,
        backgroundColor: colors.home.rope,
    },
});
