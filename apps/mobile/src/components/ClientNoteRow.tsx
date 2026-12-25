import { StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { space, typeScale } from '../constants/theme';

/** What the client asked for with the visit, in full (up to 300 characters): the text under its label, a row of a ListGroup. */
export default function ClientNoteRow({ label, text, testID }: { label: string; text: string; testID?: string }) {
    return (
        <View style={styles.row} accessible accessibilityLabel={`${label}: ${text}`} testID={testID}>
            <Text style={styles.label}>{label}</Text>
            <Text style={styles.text}>{text}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    row: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingVertical: space.sm, gap: space.xxs },
    label: { ...typeScale.body, color: colors.text.secondary },
    text: { ...typeScale.body, color: colors.text.primary },
});
