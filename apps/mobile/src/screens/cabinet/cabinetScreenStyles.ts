import { StyleSheet } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { FONT_FAMILY, layout, radii, space, surface, typeScale } from '../../constants/theme';

/*
 * «Мои записи» (client design §4.6, docs/mobile/UI_GUIDE.md): `Screen` gives the page background,
 * the 16dp gutter and sections 24 apart; one card level. The screen opens with the person, then the
 * next visit with its date block, then «Предстоящие | Прошедшие» and compact rows.
 */
export const styles = StyleSheet.create({
    pressed: { opacity: colors.interactive.pressedOpacity },
    banner: { marginBottom: 0 },

    hero: { flexDirection: 'row', alignItems: 'center', gap: space.lg, minHeight: MIN_TOUCH_TARGET },
    heroText: { flex: 1, minWidth: 0, gap: space.xxs },
    heroName: { ...typeScale.headline, color: colors.text.primary },
    heroLink: { ...typeScale.callout, color: colors.tone.accent.fg },

    nextCard: { flexDirection: 'row', alignItems: 'flex-start', gap: space.lg },
    nextDate: {
        width: 72,
        paddingVertical: space.md,
        paddingHorizontal: space.xs,
        borderRadius: radii.md,
        backgroundColor: surface.raised,
        alignItems: 'center',
    },
    nextDay: { ...typeScale.display, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    nextMonth: { ...typeScale.caption, color: colors.text.secondary },
    nextText: { flex: 1, minWidth: 0, gap: space.xxs },
    nextLabel: { ...typeScale.overline, color: colors.tone.accent.fg },
    nextWhen: { ...typeScale.bodyStrong, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    nextTitle: { ...typeScale.headline, color: colors.text.primary },
    nextMeta: { ...typeScale.caption, color: colors.text.secondary },
    nextPill: { alignSelf: 'flex-start', marginTop: space.xs },

    listBlock: { gap: space.md },
    tabs: {
        flexDirection: 'row',
        padding: space.xs,
        gap: space.xs,
        borderRadius: radii.md,
        backgroundColor: colors.surface.card,
    },
    tab: {
        flex: 1,
        minHeight: MIN_TOUCH_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space.sm,
        paddingHorizontal: space.sm,
        borderRadius: radii.sm,
    },
    tabSelected: { backgroundColor: colors.accent.primary },
    tabLabel: { ...typeScale.callout, color: colors.text.secondary, flexShrink: 1 },
    tabLabelSelected: { color: colors.accent.onFill, fontWeight: '600' },
    tabCount: {
        minWidth: 22,
        paddingHorizontal: space.xs,
        borderRadius: radii.pill,
        alignItems: 'center',
        backgroundColor: colors.fill.track,
    },
    tabCountSelected: { backgroundColor: colors.fill.onAccent },
    tabCountText: { fontFamily: FONT_FAMILY, fontSize: 12, lineHeight: 18, fontWeight: '600', color: colors.text.secondary },

    bookingsList: { gap: layout.itemGap },
    row: { gap: space.sm },
    rowMain: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    rowDate: {
        width: 48,
        height: 48,
        borderRadius: radii.md,
        backgroundColor: surface.raised,
        alignItems: 'center',
        justifyContent: 'center',
    },
    rowDay: { ...typeScale.headline, color: colors.text.primary, fontVariant: ['tabular-nums'] },
    rowMonth: { fontFamily: FONT_FAMILY, fontSize: 11, lineHeight: 14, fontWeight: '500', color: colors.text.secondary },
    rowText: { flex: 1, minWidth: 0, gap: space.xxs },
    rowService: { ...typeScale.bodyStrong, color: colors.text.primary },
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
