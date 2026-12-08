import { StyleSheet } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { layout, radii, space, surface, tabular, typeScale } from '../../constants/theme';

/** The segmented control's inner padding (home's day switch). */
const TABS_PADDING = 3;

/*
 * «Мои записи» (direction C §5.7, docs/mobile/UI_GUIDE.md): `Screen` gives the page background,
 * the 16dp gutter and sections 24 apart; one card level, radius 12, no shadows. The screen opens with
 * the person, then the next visit (date block: day in `display` over the month; time `headline`
 * tabular; service; salon), then the «Предстоящие | Прошедшие» segmented control (home's day switch:
 * the chosen segment lifted to the canvas with a hairline-strong ring) and rows with the 48 date block.
 */
export const styles = StyleSheet.create({
    pressed: { opacity: colors.interactive.pressedOpacity },
    banner: { marginBottom: 0 },

    hero: { flexDirection: 'row', alignItems: 'center', gap: space.lg, minHeight: MIN_TOUCH_TARGET },
    heroText: { flex: 1, minWidth: 0, gap: space.xxs },
    heroName: { ...typeScale.headline, color: colors.text.primary },
    heroLink: { ...typeScale.callout, fontWeight: '600', color: colors.accent.text },

    nextCard: { flexDirection: 'row', alignItems: 'flex-start', gap: space.lg, borderRadius: radii.card },
    nextDate: {
        width: 72,
        paddingVertical: space.md,
        paddingHorizontal: space.xs,
        borderRadius: radii.card,
        backgroundColor: surface.raised,
        alignItems: 'center',
    },
    nextDay: { ...typeScale.display, color: colors.text.primary, ...tabular },
    nextMonth: { ...typeScale.caption, color: colors.text.secondary },
    nextText: { flex: 1, minWidth: 0, gap: space.xxs },
    nextLabel: { ...typeScale.caption, color: colors.text.secondary },
    nextWhen: { ...typeScale.headline, color: colors.text.primary, ...tabular },
    nextTitle: { ...typeScale.bodyMedium, color: colors.text.primary },
    nextMeta: { ...typeScale.caption, color: colors.text.secondary },
    nextPill: { alignSelf: 'flex-start', marginTop: space.xs },

    listBlock: { gap: space.md },
    tabs: {
        flexDirection: 'row',
        padding: TABS_PADDING - 1,
        borderRadius: radii.card,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        backgroundColor: colors.surface.card,
    },
    tab: {
        flex: 1,
        minHeight: MIN_TOUCH_TARGET - TABS_PADDING * 2,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.sm,
        paddingHorizontal: space.sm,
        borderRadius: radii.card - TABS_PADDING,
        borderWidth: 1,
        borderColor: 'transparent',
    },
    tabSelected: { backgroundColor: colors.surface.canvas, borderColor: colors.border.light },
    tabLabel: { ...typeScale.callout, color: colors.text.secondary, flexShrink: 1 },
    tabLabelSelected: { color: colors.text.primary },
    tabCount: {
        minWidth: 22,
        paddingHorizontal: space.xs,
        borderRadius: radii.chip,
        alignItems: 'center',
        backgroundColor: surface.raised,
    },
    tabCountSelected: { backgroundColor: surface.raised },
    tabCountText: { ...typeScale.label, lineHeight: 18, color: colors.text.secondary, ...tabular },

    bookingsList: { gap: layout.itemGap },
    row: { gap: space.sm, borderRadius: radii.card },
    rowMain: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    rowDate: {
        width: 48,
        height: 48,
        borderRadius: radii.chip,
        backgroundColor: surface.raised,
        alignItems: 'center',
        justifyContent: 'center',
    },
    rowDay: { ...typeScale.headline, color: colors.text.primary, ...tabular },
    rowMonth: { ...typeScale.micro, fontWeight: '500', color: colors.text.secondary },
    rowText: { flex: 1, minWidth: 0, gap: space.xxs },
    rowService: { ...typeScale.bodyMedium, color: colors.text.primary },
    rowMeta: { ...typeScale.caption, color: colors.text.secondary },
    rowActions: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: space.sm,
        paddingTop: space.xs,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border.subtle,
    },
    rowActionsEnd: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.xs, marginLeft: 'auto' },
    footerHint: { ...typeScale.caption, color: colors.text.secondary, flexShrink: 1 },
    loadMore: { alignItems: 'center', gap: space.sm },
});
