import { useContext, useRef, type ReactNode, type RefObject } from 'react';
import {
    Platform,
    RefreshControl,
    ScrollView,
    StyleSheet,
    TextInput,
    View,
    type LayoutChangeEvent,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import KeyboardArea from './KeyboardArea';
import { colors } from '../../constants/colors';
import { layout, space } from '../../constants/theme';

/** The safe space under the content: the home indicator, plus the floating tab bar on a tab screen. */
export function useScreenBottomSpace(tabBar: boolean): number {
    // The navigators provide the insets; outside them (tests, previews) there is no inset.
    const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
    return (tabBar ? layout.tabBarClearance : space.xxxl) + insets.bottom;
}

export function screenRefreshControl(refreshing: boolean | undefined, onRefresh: (() => void | Promise<void>) | undefined) {
    if (!onRefresh) return undefined;
    return (
        <RefreshControl
            refreshing={!!refreshing}
            onRefresh={() => void onRefresh()}
            tintColor={colors.accent.fill}
            colors={[colors.accent.fill]}
            progressBackgroundColor={colors.surface.card}
        />
    );
}

/**
 * Android: when the keyboard takes a part of the page, the field that opened it is scrolled whole into view, with a line under it
 * (its hint). The system alone leaves it half under the footer when the field has just appeared (device check of 23 December 2026).
 */
function useFieldAboveKeyboard() {
    const scroll = useRef<ScrollView>(null);
    const content = useRef<View>(null);
    const offset = useRef(0);
    const height = useRef(0);
    const onLayout = (event: LayoutChangeEvent) => {
        const next = event.nativeEvent.layout.height;
        const field = next < height.current ? TextInput.State.currentlyFocusedInput() : null;
        height.current = next;
        if (!field || !content.current) return;
        field.measureLayout(content.current, (_x, y, _width, fieldHeight) => {
            const bottom = y + fieldHeight + space.xxl;
            if (bottom > offset.current + next) scroll.current?.scrollTo({ y: bottom - next, animated: true });
        });
    };
    return { scroll, content, offset, onLayout };
}

type ScreenProps = {
    children: ReactNode;
    /** Pull to refresh: both are needed. */
    refreshing?: boolean;
    onRefresh?: () => void | Promise<void>;
    /** The screen is a tab of the floating tab bar: leave room for it at the bottom. */
    tabBar?: boolean;
    /** A sticky footer (ActionBar) under the scroll area; the content gets room for it. */
    footer?: ReactNode;
    /** Lift the content over the keyboard (forms). */
    keyboard?: boolean;
    /** Vertical gap between the direct children (default: the section gap, 24). */
    gap?: number;
    /** Render without a ScrollView. A page with a long list is a ScreenList. */
    scroll?: boolean;
    contentStyle?: StyleProp<ViewStyle>;
    /** Scroll events of the page (load the next page near the end). Only with `scroll`. */
    onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    scrollEventThrottle?: number;
    testID?: string;
};

/**
 * The page of a screen: page background, the 16dp gutter, the vertical rhythm, pull to refresh
 * and the safe bottom space (home indicator, tab bar, sticky footer). The navigation header
 * carries the title: a screen starts with its content (or a ScreenIntro), never a second title.
 */
export default function Screen({
    children,
    refreshing,
    onRefresh,
    tabBar = false,
    footer,
    keyboard = false,
    gap = layout.sectionGap,
    scroll = true,
    contentStyle,
    onScroll,
    scrollEventThrottle,
    testID,
}: ScreenProps) {
    const bottomSpace = useScreenBottomSpace(tabBar);
    const bottom = footer && !tabBar ? space.xxl : bottomSpace;
    const content = [styles.content, { gap, paddingBottom: bottom }, contentStyle];
    const field = useFieldAboveKeyboard();
    const lift = keyboard && Platform.OS === 'android';

    const body = scroll ? (
        <ScrollView
            ref={field.scroll}
            // React Native's type of this prop predates React 19: a ref starts at null.
            innerViewRef={field.content as RefObject<View>}
            onLayout={lift ? field.onLayout : undefined}
            style={styles.scroll}
            contentContainerStyle={content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={keyboard ? 'on-drag' : undefined}
            automaticallyAdjustKeyboardInsets={keyboard}
            testID={testID}
            onScroll={lift ? (event) => {
                field.offset.current = event.nativeEvent.contentOffset.y;
                onScroll?.(event);
            } : onScroll}
            scrollEventThrottle={scrollEventThrottle ?? (lift ? 32 : undefined)}
            refreshControl={screenRefreshControl(refreshing, onRefresh)}
        >
            {children}
        </ScrollView>
    ) : (
        <View style={[styles.scroll, content]} testID={testID}>{children}</View>
    );

    const page = (
        <View style={styles.page}>
            {body}
            {footer}
        </View>
    );

    if (!keyboard) return page;
    return (
        <KeyboardArea style={styles.page}>
            {page}
        </KeyboardArea>
    );
}

const styles = StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.surface.page },
    scroll: { flex: 1 },
    content: {
        paddingHorizontal: layout.gutter,
        paddingTop: space.lg,
    },
});
