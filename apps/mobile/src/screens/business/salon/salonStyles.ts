import { StyleSheet } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../../constants/accessibility';
import { colors } from '../../../constants/colors';
import { layout, radii, space, tabular, typeScale } from '../../../constants/theme';

/*
 * The salon page of direction C (§5.2): compact and exact — 12-radius surfaces on the canvas, no
 * shadows, 8 between rows, 24 between sections, ink for actions and selection, violet only on free
 * time, magenta only on the offer line.
 */
export const salonStyles = StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.surface.page },
    scroll: { flex: 1 },
    content: { paddingHorizontal: layout.gutter, paddingTop: space.lg, paddingBottom: space.xxxl },
    block: { marginBottom: space.xxl },
    blockTight: { marginBottom: space.md },
    flex: { flex: 1, minWidth: 0 },

    // Identity (no card): 72 thumb, name, one meta line.
    identity: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
    identityText: { flex: 1, minWidth: 0, gap: space.xs },
    title: { ...typeScale.title, color: colors.text.primary },
    meta: { ...typeScale.caption, ...tabular, color: colors.text.secondary },
    metaLink: { textDecorationLine: 'underline', textDecorationStyle: 'dotted' },

    // Branch switch: the segmented look of the day switch, or a chip row with 4+ branches.
    branchSwitch: { gap: space.sm },
    branchAddress: { ...typeScale.caption, color: colors.text.secondary },

    // Availability panel.
    panel: { padding: space.md, borderRadius: radii.card, backgroundColor: colors.surface.card, gap: space.md },
    panelHeader: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
    panelTitle: { ...typeScale.callout, fontWeight: '400', color: colors.text.secondary, flexShrink: 1 },
    panelDay: { fontWeight: '600', color: colors.text.primary },
    panelScope: { ...typeScale.caption, color: colors.text.tertiary, marginLeft: 'auto', textAlign: 'right', flexShrink: 1 },
    panelText: { ...typeScale.body, color: colors.text.primary },
    panelError: { gap: space.sm, alignItems: 'flex-start' },
    panelHint: { ...typeScale.caption, color: colors.text.tertiary, marginTop: space.sm },
    textAction: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center' },
    textActionLabel: { ...typeScale.callout, fontWeight: '600', color: colors.accent.text },

    // Promotion line.
    promoLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: MIN_TOUCH_TARGET },
    promoText: { ...typeScale.callout, color: colors.tone.promo.fg, flex: 1, minWidth: 0 },

    // Anchor tabs: sticky under the header, canvas fill, hairline bottom.
    tabsBar: {
        backgroundColor: colors.surface.page,
        borderBottomWidth: 1,
        borderBottomColor: colors.border.subtle,
        marginHorizontal: -layout.gutter,
        paddingHorizontal: layout.gutter,
        flexDirection: 'row',
        gap: space.lg,
        marginBottom: space.lg,
    },
    tab: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
    tabActive: { borderBottomColor: colors.text.primary },
    tabLabel: { ...typeScale.callout, color: colors.text.secondary },
    tabLabelActive: { color: colors.text.primary, fontWeight: '600' },

    // Sections.
    section: { marginBottom: space.xxl, gap: space.sm },
    sectionTitle: { ...typeScale.headline, color: colors.text.primary },
    groupLabel: { ...typeScale.caption, color: colors.text.tertiary, marginTop: space.lg, marginBottom: space.xs },
    groupLabelFirst: { marginTop: 0 },
    serviceList: { gap: 6 },

    // Master filter chip «Мастер: … ×».
    filterChip: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 36,
        paddingLeft: space.md,
        borderRadius: radii.chip,
        borderWidth: 1,
        borderColor: colors.border.light,
        backgroundColor: colors.surface.card,
        marginBottom: space.xs,
    },
    filterChipText: { ...typeScale.caption, color: colors.text.primary, flexShrink: 1 },
    filterChipStrong: { fontWeight: '600' },
    filterChipClear: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center', marginVertical: -4 },

    // Masters: cards 150 wide that scroll to the screen edges.
    bleed: { marginHorizontal: -layout.gutter, flexGrow: 0 },
    bleedContent: { paddingHorizontal: layout.gutter, gap: space.sm },
    masterCard: {
        width: 150,
        minHeight: 120,
        gap: space.sm,
        padding: space.md,
        borderRadius: radii.card,
        borderWidth: 1.5,
        borderColor: 'transparent',
        backgroundColor: colors.surface.card,
    },
    masterCardSelected: { borderColor: colors.selected.border },
    masterName: { ...typeScale.bodyStrong, color: colors.text.primary },

    // Branches.
    branchRow: { padding: space.md, borderRadius: radii.card, backgroundColor: colors.surface.card, gap: space.sm },
    branchTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    branchName: { ...typeScale.bodyStrong, color: colors.text.primary },
    hours: { gap: space.xs },
    hoursLine: { flexDirection: 'row', gap: space.md },
    hoursDays: { ...typeScale.caption, ...tabular, color: colors.text.secondary, minWidth: 56 },
    hoursText: { ...typeScale.caption, ...tabular, color: colors.text.secondary, flex: 1 },
    hoursToday: { color: colors.text.primary, fontWeight: '500' },
    hoursClosed: { ...typeScale.caption, color: colors.text.primary },
    iconAction: {
        width: MIN_TOUCH_TARGET,
        height: MIN_TOUCH_TARGET,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.light,
        alignItems: 'center',
        justifyContent: 'center',
    },

    // Links and contacts: outline chips that wrap.
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    chip: {
        minHeight: MIN_TOUCH_TARGET,
        maxWidth: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        paddingHorizontal: space.md,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.light,
    },
    chipText: { ...typeScale.callout, color: colors.text.primary, flexShrink: 1 },

    // About.
    aboutWrap: { gap: space.xs, alignItems: 'flex-start' },
    about: { ...typeScale.body, color: colors.text.secondary },
    notice: { ...typeScale.body, color: colors.text.secondary },

    // Photo viewer.
    photoBackdrop: { flex: 1, backgroundColor: colors.surface.overlay, justifyContent: 'center' },
    photo: { width: '100%', height: '80%' },
    photoClose: {
        position: 'absolute',
        top: space.xxxl,
        right: space.lg,
        width: MIN_TOUCH_TARGET,
        height: MIN_TOUCH_TARGET,
        borderRadius: radii.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.surface.card,
    },

    // Loading.
    skeleton: { gap: space.xxl },
    skeletonRows: { gap: 6 },
});
