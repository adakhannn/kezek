import { Children, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { space } from '../../constants/theme';

/**
 * The buttons of one choice; pass them without `fullWidth`, the row gives them their width. They stand side by side while every label
 * fits, and one that does not (another language, a narrow phone, large letters) moves to its own line: a Button without room shrinks its
 * label and then cuts it. Each button starts from the width of its label, is never narrower than its share and grows with the line.
 */
export default function ButtonRow({ children, columns, mainLast = false, style, testID }: {
    children: ReactNode;
    /** How many equal shares a line has; as many as there are buttons by default. */
    columns?: number;
    /** The main button is the last one, after «Отмена»: one under another it comes first. `wide` also gives it the room «Отмена» does not need. */
    mainLast?: boolean | 'wide';
    style?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const buttons = Children.toArray(children);
    const wide = mainLast === 'wide';
    const shares = columns ?? Math.max(buttons.length, 1) + (wide ? 1 : 0);
    // Three percent stand for the gaps.
    const minWidth = `${Math.floor(100 / shares) - 3}%` as const;
    return (
        <View style={[styles.row, mainLast ? styles.mainFirst : null, style]} testID={testID}>
            {buttons.map((button, index) => (
                <View key={index} style={{ minWidth, flexGrow: wide && index === buttons.length - 1 ? 3 : 1 }}>{button}</View>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
    mainFirst: { flexWrap: 'wrap-reverse' },
});
