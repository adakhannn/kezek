import { StyleSheet, Text } from 'react-native';

import MotionPressable from '../../components/ui/MotionPressable';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';

/** A button on an amber sign: the filled one, a second with a ring, or plain underlined words. */
export function SignButton({ title, look, onPress, link = false, testID }: {
    title: string;
    look: 'solid' | 'outlined' | 'plain';
    onPress: () => void;
    /** It leads to another screen or out of the app. */
    link?: boolean;
    testID: string;
}) {
    return (
        <MotionPressable onPress={onPress} accessibilityRole={link ? 'link' : 'button'} style={[styles.button, styles[look]]} testID={testID}>
            <Text style={[styles.title, look === 'solid' ? styles.titleSolid : null, look === 'plain' ? styles.titlePlain : null]}>{title}</Text>
        </MotionPressable>
    );
}

const styles = StyleSheet.create({
    button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: radii.md },
    solid: { backgroundColor: colors.home.signButton },
    outlined: { borderWidth: 1.5, borderColor: colors.home.signDeep },
    plain: { minHeight: MIN_TOUCH_TARGET },
    title: { ...typeScale.button, fontSize: 16, color: colors.home.onSign, textAlign: 'center' },
    titleSolid: { color: colors.home.onFront },
    titlePlain: { fontWeight: '500', textDecorationLine: 'underline' },
});
