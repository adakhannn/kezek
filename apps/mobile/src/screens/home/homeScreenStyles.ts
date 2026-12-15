import { StyleSheet } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { layout, space, typeScale } from '../../constants/theme';

import { SEARCH_DOCK_CLEARANCE } from './SearchDock';

/*
 * Home of direction C (docs/design/CLIENT_DESIGN_DIRECTION.md §5.1): signed-in extras, the question,
 * tiles (14 below), the day switch (12 below), then the sections (24 between them, rows 8 apart).
 * The list keeps room under its last row for the search dock and the floating tab bar.
 */
export const styles = StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.surface.page },
    list: { flex: 1, backgroundColor: colors.surface.page },
    listContent: {
        paddingHorizontal: layout.gutter,
        paddingTop: space.sm,
        paddingBottom: SEARCH_DOCK_CLEARANCE,
    },
    header: { gap: space.md, marginBottom: space.xs },
    extras: { gap: space.sm },
    sectionTitle: { marginTop: space.lg, marginBottom: space.xxs },
    rowWrap: { marginBottom: space.sm },
    emptyWrap: { marginTop: space.lg },
    listFooter: { paddingVertical: space.xxl },
    footerBlock: { marginTop: space.xxl, gap: space.xxl },

    headerActions: { flexDirection: 'row', alignItems: 'center', paddingRight: space.xs },
    headerSignIn: {
        minHeight: MIN_TOUCH_TARGET,
        minWidth: MIN_TOUCH_TARGET,
        justifyContent: 'center',
        paddingHorizontal: space.md,
    },
    headerSignInText: { ...typeScale.callout, fontWeight: '600', color: colors.accent.text },
    pressed: { opacity: colors.interactive.pressedOpacity },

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
    nearbyDistance: { ...typeScale.callout, color: colors.text.primary, fontVariant: ['tabular-nums'] },
});
