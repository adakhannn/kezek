import { StyleSheet } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { layout, radii, space, tabular, typeScale } from '../../constants/theme';

/*
 * The public business page as a storefront (docs/design/CLIENT_DESIGN_DIRECTION.md §4.2): the
 * identity on the page (no card), then titled sections with one card level each, and the sticky
 * «Записаться» bar. No counters, no badges besides a master's ranking.
 */
export const styles = StyleSheet.create({
    loading: { gap: space.xxl },
    flex: { flex: 1, minWidth: 0 },
    pressed: { opacity: colors.interactive.pressedOpacity },

    identity: { gap: space.lg },
    identityTop: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
    identityText: { flex: 1, minWidth: 0, gap: space.xs },
    title: { ...typeScale.title, color: colors.text.primary },
    description: { gap: space.xs, alignItems: 'flex-start' },
    metaText: { ...typeScale.body, color: colors.text.secondary },
    notice: { ...typeScale.callout, fontWeight: '400', color: colors.tone.warning.fg },

    // Contact and directory links: pills that wrap.
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    chip: {
        minHeight: MIN_TOUCH_TARGET,
        maxWidth: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingHorizontal: space.md,
        borderRadius: radii.pill,
        backgroundColor: colors.surface.elevated,
    },
    chipText: { ...typeScale.callout, color: colors.text.primary, flexShrink: 1 },

    sectionLink: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: space.xs },
    sectionLinkText: { ...typeScale.callout, fontWeight: '600', color: colors.accent.text },

    // Rows inside one ListGroup (services, promotions).
    row: {
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
    },
    itemTitle: { ...typeScale.bodyStrong, color: colors.text.primary },
    itemText: { ...typeScale.callout, fontWeight: '400', color: colors.text.secondary },
    itemMeta: { ...typeScale.caption, color: colors.text.secondary },
    price: { ...typeScale.bodyStrong, ...tabular, color: colors.text.primary, textAlign: 'right', maxWidth: '45%' },
    promotionIcon: {
        width: 40,
        height: 40,
        borderRadius: radii.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.tone.promo.bg,
    },

    // Masters: one line of cards that scrolls to the screen edges.
    bleed: { marginHorizontal: -layout.gutter, flexGrow: 0 },
    bleedContent: { paddingHorizontal: layout.gutter, gap: space.md },
    masterCard: {
        width: 132,
        minHeight: 156,
        alignItems: 'center',
        gap: space.xs,
        padding: space.md,
        borderRadius: radii.lg,
        backgroundColor: colors.surface.card,
    },
    masterName: { ...typeScale.callout, fontWeight: '600', color: colors.text.primary, textAlign: 'center' },

    // Branches: rows of one group with route and call buttons on the right.
    branchRow: { gap: space.sm, paddingVertical: space.md },
    branchTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    iconAction: {
        width: MIN_TOUCH_TARGET,
        height: MIN_TOUCH_TARGET,
        borderRadius: radii.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.elevated,
    },
});
