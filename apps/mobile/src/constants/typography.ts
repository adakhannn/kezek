import { TextStyle } from 'react-native';

import { FONT_FAMILY } from './theme';

export const typography = {
    display: {
        fontFamily: FONT_FAMILY,
        fontSize: 34,
        lineHeight: 38,
        fontWeight: '700',
        letterSpacing: -0.8,
    } satisfies TextStyle,
    pageTitle: {
        fontFamily: FONT_FAMILY,
        fontSize: 28,
        lineHeight: 32,
        fontWeight: '700',
        letterSpacing: -0.6,
    } satisfies TextStyle,
    sectionTitle: {
        fontFamily: FONT_FAMILY,
        fontSize: 20,
        lineHeight: 24,
        fontWeight: '600',
        letterSpacing: -0.3,
    } satisfies TextStyle,
    body: {
        fontFamily: FONT_FAMILY,
        fontSize: 16,
        lineHeight: 24,
        fontWeight: '400',
    } satisfies TextStyle,
    caption: {
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        lineHeight: 20,
        fontWeight: '400',
    } satisfies TextStyle,
    label: {
        fontFamily: FONT_FAMILY,
        fontSize: 13,
        lineHeight: 17,
        fontWeight: '600',
        letterSpacing: 0.2,
    } satisfies TextStyle,
    metric: {
        fontFamily: FONT_FAMILY,
        fontSize: 30,
        lineHeight: 32,
        fontWeight: '700',
        letterSpacing: -0.8,
    } satisfies TextStyle,
};
