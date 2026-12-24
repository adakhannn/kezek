import { StyleSheet } from 'react-native';

import { colors } from '../../constants/colors';
import { radii, space, surface, tabular, typeScale } from '../../constants/theme';

/*
 * One booking (direction C §5.6): the visit on the page (status, date in `display`, time in `time`,
 * services `bodyMedium`, duration · price ink2), quick tiles on `raised`, the track (ink for done steps,
 * hairline for open ones), details, manage. Cards radius 12, no shadows.
 */
export const styles = StyleSheet.create({
    banner: { marginBottom: 0 },

    hero: { gap: space.xs },
    heroTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, marginBottom: space.xs },
    heroLabel: { ...typeScale.caption, fontWeight: '600', color: colors.text.secondary },
    date: { ...typeScale.display, color: colors.text.primary },
    time: { ...typeScale.time, color: colors.text.primary },
    serviceName: { ...typeScale.bodyMedium, color: colors.text.primary, marginTop: space.sm },
    heroMeta: { ...typeScale.body, color: colors.text.secondary, ...tabular },

    quickRow: { flexDirection: 'row', gap: space.sm },
    quickCell: { flex: 1 },
    quickTile: {
        minHeight: 64,
        borderRadius: radii.card,
        backgroundColor: surface.raised,
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.xs,
        paddingHorizontal: space.xs,
        paddingVertical: space.sm,
    },
    quickLabel: { ...typeScale.caption, fontWeight: '600', color: colors.text.primary },

    timelineRow: {
        flexDirection: 'row',
        padding: space.lg,
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
    },
    timelineStep: { flex: 1, alignItems: 'center', gap: space.sm },
    timelineConnector: {
        position: 'absolute',
        top: 11,
        right: '50%',
        left: '-50%',
        // From dot to dot: a half of the dot on each side, so the line does not cross the tick.
        marginHorizontal: 12,
        height: 2,
        backgroundColor: colors.border.light,
    },
    timelineConnectorDone: { backgroundColor: colors.accent.primary },
    timelineDot: {
        width: 24,
        height: 24,
        borderRadius: 12,
        borderWidth: 2,
        borderColor: colors.border.light,
        backgroundColor: colors.surface.card,
        alignItems: 'center',
        justifyContent: 'center',
    },
    timelineDotDone: { backgroundColor: colors.accent.primary, borderColor: colors.accent.primary },
    timelineLabel: { ...typeScale.caption, color: colors.text.tertiary, textAlign: 'center' },
    timelineLabelDone: { color: colors.text.primary },

    trackEnd: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        padding: space.lg,
        borderRadius: radii.card,
        backgroundColor: colors.surface.card,
    },
    trackEndDanger: { backgroundColor: colors.tone.danger.bg },
    trackEndBody: { flex: 1, gap: space.xxs },
    trackEndText: { ...typeScale.bodyStrong, color: colors.text.primary },
    trackEndReason: { ...typeScale.callout, fontWeight: '400', color: colors.text.primary },

    serviceRow: { minHeight: 48, justifyContent: 'center', paddingVertical: space.md },
    serviceLine: { ...typeScale.body, color: colors.text.primary },

    benefit: { gap: space.sm, borderRadius: radii.card },
    benefitRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    benefitLine: { ...typeScale.callout, fontWeight: '400', color: colors.text.primary, flexShrink: 1 },
    total: { ...typeScale.headline, color: colors.tone.success.fg, marginTop: space.xs },

    review: { gap: space.sm, borderRadius: radii.card },
    stars: { fontSize: 20, letterSpacing: 2, color: colors.tone.warning.fg },
    reviewText: { ...typeScale.body, color: colors.text.secondary },

    notice: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.sm,
        padding: space.md,
        borderRadius: radii.card,
        backgroundColor: colors.tone.info.bg,
    },
    noticeText: { ...typeScale.callout, fontWeight: '400', color: colors.text.primary, flex: 1 },

    manage: { gap: space.sm },
    cancelText: { color: colors.tone.danger.fg },

    skeletonTiles: { flexDirection: 'row', gap: space.sm },
});
