import { useCallback, type ReactElement } from 'react';
import { FlatList, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { colors } from '../../constants/colors';
import { layout, space } from '../../constants/theme';
import { screenRefreshControl, useScreenBottomSpace } from './Screen';

type ScreenListProps<T> = {
    data: readonly T[];
    keyExtractor: (item: T) => string;
    renderItem: (item: T) => ReactElement;
    /** What stands above the rows; its last block (the list's title or tabs) keeps the row gap to them. */
    header?: ReactElement | null;
    /** What stands below the rows, a section gap away. */
    footer?: ReactElement | null;
    /** Space between the rows, and between the header and the first row. */
    itemGap?: number;
    refreshing?: boolean;
    onRefresh?: () => void | Promise<void>;
    tabBar?: boolean;
    /** The header holds a text field: keep it above the keyboard, close the keyboard on drag. */
    keyboard?: boolean;
    onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    scrollEventThrottle?: number;
    testID?: string;
};

/**
 * Screen for a page whose rows can be many (audit M11): the same gutter, gaps, refresh and bottom
 * space, but the rows are virtualized. The header and the footer are elements, not components, so a
 * text field or an open block in them keeps its state while the rows change.
 */
export default function ScreenList<T>({
    data,
    keyExtractor,
    renderItem,
    header,
    footer,
    itemGap = layout.itemGap,
    refreshing,
    onRefresh,
    tabBar = false,
    keyboard = false,
    onScroll,
    scrollEventThrottle,
    testID,
}: ScreenListProps<T>) {
    const bottom = useScreenBottomSpace(tabBar);
    // One component while the gap is the same: a new one each render would mount every separator again.
    const Separator = useCallback(() => <View style={{ height: itemGap }} />, [itemGap]);
    return (
        <FlatList
            style={styles.page}
            contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
            data={data}
            keyExtractor={keyExtractor}
            renderItem={({ item }) => renderItem(item)}
            ItemSeparatorComponent={Separator}
            ListHeaderComponent={header ? <View style={[styles.block, data.length > 0 ? { paddingBottom: itemGap } : null]}>{header}</View> : null}
            ListFooterComponent={footer ? <View style={[styles.block, styles.footer]}>{footer}</View> : null}
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={7}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={keyboard ? 'on-drag' : undefined}
            automaticallyAdjustKeyboardInsets={keyboard}
            onScroll={onScroll}
            scrollEventThrottle={scrollEventThrottle}
            refreshControl={screenRefreshControl(refreshing, onRefresh)}
            testID={testID}
        />
    );
}

const styles = StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.surface.page },
    content: { paddingHorizontal: layout.gutter, paddingTop: space.lg },
    block: { gap: layout.sectionGap },
    footer: { paddingTop: layout.sectionGap },
});
