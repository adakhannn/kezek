import { Platform, type TextStyle, type ViewStyle } from 'react-native';

import { colors } from './colors';

/*
 * Design tokens of the mobile app. docs/mobile/UI_GUIDE.md explains when to use each one.
 * `colors` (constants/colors.ts) stays the palette; this file adds the scales a layout needs.
 */

/** Spacing scale (dp). Use these steps only; never ad-hoc 6, 10, 14, 18, 26. */
export const space = {
    none: 0,
    xxs: 2,
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 24,
    xxxl: 32,
    huge: 48,
} as const;

/** The one horizontal screen gutter: content, sections and cards start 16dp from the edge. */
export const GUTTER = space.lg;

/** Vertical rhythm: between sections of a screen, and between items inside a section. */
export const layout = {
    gutter: GUTTER,
    sectionGap: space.xxl,
    itemGap: space.md,
    fieldGap: space.lg,
    /** Space a floating tab bar covers at the bottom of a tab screen (bar 74-84 + 12 offset + air). */
    tabBarClearance: Platform.select({ ios: 120, default: 108 }) as number,
    /**
     * Height of a native-stack navigation header below the status bar (iOS 44, Android 64 for
     * Material 3). Overlays outside the navigator (the toast) start below it.
     */
    headerHeight: Platform.select({ ios: 44, default: 64 }) as number,
    /** Height of the sticky action bar of a form (button 52 + padding). */
    actionBarHeight: 84,
    maxContentWidth: 640,
} as const;

/**
 * Corner radii. Direction C (client screens and every new component): `card` 12 for cards, rows,
 * panels, tiles, buttons and inputs; `chip` 8 for chips, slots, 48 thumbs and status pills;
 * `sheet` 16 for the top corners of a sheet. `lg` (16) stays for staff/owner cards.
 */
export const radii = {
    xs: 6,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 28,
    pill: 999,
    card: 12,
    chip: 8,
    sheet: 16,
} as const;

/**
 * The app's typeface: static Geist 400-700, embedded by the expo-font plugin as one family
 * (app.json). Use it with fontWeight; a build without the font falls back to the system face.
 */
export const FONT_FAMILY = 'Geist';

/** Times, prices and day numbers line up when digits are monospaced. */
export const tabular = { fontVariant: ['tabular-nums'] } as const satisfies TextStyle;

/**
 * Type scale (docs/design/CLIENT_DESIGN_DIRECTION.md §2.3, direction C). `display` is for
 * «Что сделаем?», «Вы записаны» and the date on booking details; `title` for the salon name on its
 * page; `time` for a chosen or booked time. Weights 400–600; at most three sizes on one card.
 * `overline` and `metric` stay for staff/owner screens.
 */
export const typeScale = {
    display: { fontFamily: FONT_FAMILY, fontSize: 28, lineHeight: 34, fontWeight: '600', letterSpacing: -1 },
    title: { fontFamily: FONT_FAMILY, fontSize: 24, lineHeight: 28, fontWeight: '600', letterSpacing: -0.7 },
    time: { fontFamily: FONT_FAMILY, fontSize: 20, lineHeight: 24, fontWeight: '600', letterSpacing: -0.4, fontVariant: ['tabular-nums'] },
    headline: { fontFamily: FONT_FAMILY, fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.17 },
    body: { fontFamily: FONT_FAMILY, fontSize: 15, lineHeight: 22, fontWeight: '400' },
    bodyMedium: { fontFamily: FONT_FAMILY, fontSize: 15, lineHeight: 22, fontWeight: '500' },
    bodyStrong: { fontFamily: FONT_FAMILY, fontSize: 15, lineHeight: 22, fontWeight: '600' },
    button: { fontFamily: FONT_FAMILY, fontSize: 15, lineHeight: 20, fontWeight: '600' },
    callout: { fontFamily: FONT_FAMILY, fontSize: 14, lineHeight: 20, fontWeight: '500' },
    caption: { fontFamily: FONT_FAMILY, fontSize: 13, lineHeight: 18, fontWeight: '400' },
    label: { fontFamily: FONT_FAMILY, fontSize: 12, lineHeight: 16, fontWeight: '500' },
    micro: { fontFamily: FONT_FAMILY, fontSize: 11, lineHeight: 14, fontWeight: '400', fontVariant: ['tabular-nums'] },
    overline: { fontFamily: FONT_FAMILY, fontSize: 12, lineHeight: 16, fontWeight: '600', letterSpacing: 0.5, textTransform: 'uppercase' },
    metric: { fontFamily: FONT_FAMILY, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4 },
} as const satisfies Record<string, TextStyle>;

/** Text colors by importance. `tertiary` only for meta under something that is already readable. */
export const text = {
    primary: colors.text.primary,
    secondary: colors.text.secondary,
    tertiary: colors.text.tertiary,
    onAccent: colors.accent.onFill,
    accent: colors.accent.text,
    danger: colors.tone.danger.fg,
    success: colors.tone.success.fg,
    warning: colors.tone.warning.fg,
} as const;

/** Surface levels, darkest first: canvas (behind everything) < page < card < raised < overlay. */
export const surface = {
    canvas: colors.surface.canvas,
    page: colors.surface.page,
    card: colors.surface.card,
    raised: colors.surface.elevated,
    emphasis: colors.surface.emphasis,
    overlay: colors.surface.overlay,
} as const;

/** Elevation: dark surfaces read depth from the lighter fill; the shadow only lifts floating things. */
export const elevation = {
    none: {} as ViewStyle,
    card: colors.shadow.sm as ViewStyle,
    raised: colors.shadow.md as ViewStyle,
    floating: colors.shadow.lg as ViewStyle,
} as const;

export type Tone = keyof typeof colors.tone;

export const theme = { space, layout, radii, typeScale, text, surface, elevation, colors } as const;
