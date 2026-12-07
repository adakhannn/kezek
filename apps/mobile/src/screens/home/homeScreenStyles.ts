import { StyleSheet } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { layout, radii, space, typeScale } from '../../constants/theme';

/*
 * Home (docs/design/CLIENT_DESIGN_DIRECTION.md §4.1): the header bar carries only the wordmark;
 * then the hero line, search, the audience toggle, category chips, and the salon list right away.
 * Client screens breathe more: 32 between sections, 12 between items, 16 inside cards.
 */
const CLIENT_SECTION_GAP = space.xxxl;

export const styles = StyleSheet.create({
    list: { flex: 1, backgroundColor: colors.surface.page },
    listContent: {
        paddingHorizontal: layout.gutter,
        paddingTop: space.sm,
        paddingBottom: layout.tabBarClearance,
    },
    header: { gap: space.lg, marginBottom: space.md },
    headerBlock: { gap: CLIENT_SECTION_GAP },
    filters: { gap: space.md },
    itemGap: { height: layout.itemGap },
    listFooter: { paddingVertical: space.xxl },
    footerBlock: { marginTop: CLIENT_SECTION_GAP, gap: CLIENT_SECTION_GAP },

    hero: { gap: space.xs },
    heroTitle: { ...typeScale.display, color: colors.text.primary },
    heroSubtitle: { ...typeScale.body, color: colors.text.secondary },

    headerSignIn: {
        minHeight: MIN_TOUCH_TARGET,
        minWidth: MIN_TOUCH_TARGET,
        justifyContent: 'center',
        paddingHorizontal: space.md,
    },
    headerSignInText: { ...typeScale.callout, fontWeight: '600', color: colors.accent.text },

    clearButton: {
        minWidth: MIN_TOUCH_TARGET,
        minHeight: MIN_TOUCH_TARGET,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: -space.sm,
    },

    salonsTitle: { ...typeScale.headline, color: colors.text.primary, marginTop: space.lg },

    sectionAction: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: space.xs },
    sectionActionText: { ...typeScale.callout, fontWeight: '600', color: colors.accent.text },

    // Upcoming bookings: rows of one ListGroup.
    bookingRow: {
        minHeight: 64,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.md,
    },
    bookingDay: {
        width: 44,
        height: 44,
        borderRadius: radii.md,
        backgroundColor: colors.tone.accent.bg,
        alignItems: 'center',
        justifyContent: 'center',
    },
    bookingMain: { flex: 1, minWidth: 0, gap: space.xxs },
    bookingTitle: { ...typeScale.bodyStrong, color: colors.text.primary },
    bookingMeta: { ...typeScale.caption, color: colors.text.secondary },
    bookingWhen: { ...typeScale.caption, color: colors.text.primary, fontWeight: '600' },
    bookingSide: { alignItems: 'flex-end', gap: space.xs, maxWidth: '42%' },
    pressed: { opacity: colors.interactive.pressedOpacity },

    // Recent places: one line of small cards (logo 32 + name) that scrolls to the screen edges.
    bleedRow: { marginHorizontal: -layout.gutter, flexGrow: 0 },
    bleedContent: { paddingHorizontal: layout.gutter, gap: space.sm },
    placeChip: {
        minHeight: 48,
        maxWidth: 220,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingLeft: space.sm,
        paddingRight: space.lg,
        borderRadius: radii.md,
        backgroundColor: colors.surface.card,
    },
    placeChipText: { ...typeScale.callout, color: colors.text.primary, flexShrink: 1 },

    // Secondary entries after the list, and the branches «Рядом со мной» found.
    entries: { gap: space.md },
    nearbyRow: {
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.sm,
    },
    nearbyRowDisabled: { opacity: colors.interactive.disabledOpacity },
    nearbyRowMain: { flex: 1, minWidth: 0, gap: space.xxs },
    nearbyRowName: { ...typeScale.bodyStrong, color: colors.text.primary },
    nearbyRowMeta: { ...typeScale.caption, color: colors.text.secondary },
    nearbyDistance: { ...typeScale.callout, color: colors.accent.text, fontVariant: ['tabular-nums'] },

    // Salon card: one flat card (no border, no shadow), the whole card pressable.
    businessCard: {
        gap: space.md,
        padding: space.lg,
        borderRadius: radii.lg,
        backgroundColor: colors.surface.card,
    },
    businessTop: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
    businessMain: { flex: 1, minWidth: 0, gap: space.xxs },
    businessName: { ...typeScale.headline, color: colors.text.primary },
    businessMeta: { ...typeScale.caption, color: colors.text.secondary },
    businessPromo: { ...typeScale.caption, fontWeight: '600', color: colors.tone.promo.fg },
    businessAction: { flexDirection: 'row' },
});
