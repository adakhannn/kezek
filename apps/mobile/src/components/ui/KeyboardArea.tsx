import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dimensions, Keyboard, KeyboardAvoidingView, Platform, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';

/**
 * The page of a form or a sheet: its content stays above the keyboard on both platforms. Give it a style that fills the
 * height; it must reach the bottom of the screen.
 *
 * Android: the app draws edge to edge, so the system does not make the window smaller and KeyboardAvoidingView without a
 * behavior does nothing. The room is what the keyboard takes from the bottom of the screen, less what the system has
 * already taken from this view. measureInWindow is not used: under a navigation header it counts from below the status
 * bar and in a modal from the top of the screen (device check of 22 December 2026).
 */
export default function KeyboardArea({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
    const [covered, setCovered] = useState(0);
    const [height, setHeight] = useState(0);
    const heightAtRest = useRef(0);

    useEffect(() => {
        if (Platform.OS !== 'android') return;
        const shown = Keyboard.addListener('keyboardDidShow', ({ endCoordinates }) =>
            setCovered(Math.max(0, Dimensions.get('screen').height - endCoordinates.screenY)));
        const hidden = Keyboard.addListener('keyboardDidHide', () => setCovered(0));
        return () => {
            shown.remove();
            hidden.remove();
        };
    }, []);

    if (Platform.OS === 'ios') return <KeyboardAvoidingView behavior="padding" style={style}>{children}</KeyboardAvoidingView>;

    const onLayout = (event: LayoutChangeEvent) => {
        const next = event.nativeEvent.layout.height;
        if (covered === 0) heightAtRest.current = next;
        setHeight(next);
    };
    const room = covered > 0 ? Math.max(0, covered - Math.max(0, heightAtRest.current - height)) : 0;
    // The padding already in the style (a sheet's safe space) is not needed above the keyboard.
    return <View onLayout={onLayout} style={[style, room > 0 && { paddingBottom: room }]}>{children}</View>;
}
