import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors } from '../../../constants/colors';
import { radii, space, typeScale } from '../../../constants/theme';
import { useLanguage } from '../../../i18n';

/**
 * «Важно» with the pinned notes of a booking's client (client card step 2): booking details and the shift
 * line show the text. Nothing when the client has no pinned note.
 */
export default function PinnedNotesNotice({ text, compact = false, testID }: { text: string | null; compact?: boolean; testID?: string }) {
    const { t } = useLanguage();
    if (!text) return null;
    const label = t('clientCard.notes.important');
    return (
        <View
            style={[styles.box, compact ? styles.compact : null]}
            accessible
            accessibilityLabel={`${label}: ${text}`}
            testID={testID}
        >
            <Ionicons name="alert-circle" size={compact ? 14 : 18} color={colors.tone.warning.fg} />
            <View style={styles.body}>
                <Text style={styles.label}>{label}</Text>
                <Text style={compact ? styles.textCompact : styles.text}>{text}</Text>
            </View>
        </View>
    );
}

/** The «Важно» mark of a list row: an icon only (the text is in the booking's details). */
export function PinnedMark({ testID }: { testID?: string }) {
    const { t } = useLanguage();
    return (
        <View style={styles.mark} accessible accessibilityLabel={t('clientCard.notes.importantMark')} testID={testID}>
            <Ionicons name="alert-circle" size={16} color={colors.tone.warning.fg} />
        </View>
    );
}

const styles = StyleSheet.create({
    box: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: space.sm,
        padding: space.md,
        borderRadius: radii.md,
        backgroundColor: colors.tone.warning.bg,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.tone.warning.border,
    },
    compact: { padding: space.sm },
    body: { flex: 1, minWidth: 0, gap: space.xxs },
    label: { ...typeScale.overline, color: colors.tone.warning.fg },
    text: { ...typeScale.callout, color: colors.text.primary },
    textCompact: { ...typeScale.caption, color: colors.text.primary },
    mark: { flexDirection: 'row', alignItems: 'center' },
});
