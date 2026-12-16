import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CANCEL_REASON_CODES, CANCEL_REASON_TEXT_MAX, type CancelReasonCode } from '@core-domain/booking';

import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { radii, space, typeScale } from '../constants/theme';
import { useLanguage } from '../i18n';
import MotionPressable from './ui/MotionPressable';

/** The reasons of a cancellation, of a move and of «Не смогу принять»: one list, and a text for «Другое» only. */
export default function CancelReasonFields({ code, text, onCode, onText, request = false }: {
    code: CancelReasonCode | null;
    text: string;
    onCode: (code: CancelReasonCode) => void;
    onText: (text: string) => void;
    /** A master's «Не смогу принять»: read by the managers, not by the client. */
    request?: boolean;
}) {
    const { t } = useLanguage();
    return (
        <>
            <View accessibilityRole="radiogroup">
                {CANCEL_REASON_CODES.map((value) => (
                    <MotionPressable
                        key={value}
                        onPress={() => onCode(value)}
                        style={styles.option}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: code === value }}
                        testID={`cancel-reason-${value}`}
                    >
                        <Ionicons
                            name={code === value ? 'radio-button-on' : 'radio-button-off'}
                            size={22}
                            color={code === value ? colors.text.primary : colors.text.tertiary}
                        />
                        <Text style={styles.optionText}>{t(request && value === 'master_unavailable' ? 'cancelRequest.askReason' : `cancelReason.${value}`)}</Text>
                    </MotionPressable>
                ))}
            </View>
            {code === 'other' ? (
                <>
                    <TextInput
                        style={styles.text}
                        value={text}
                        onChangeText={onText}
                        placeholder={t('cancelReason.otherLabel')}
                        placeholderTextColor={colors.text.tertiary}
                        accessibilityLabel={t('cancelReason.otherLabel')}
                        multiline
                        maxLength={CANCEL_REASON_TEXT_MAX}
                        testID="cancel-reason-text"
                    />
                    <Text style={styles.hint}>{t(request ? 'cancelRequest.askOtherHint' : 'cancelReason.otherHint')}</Text>
                </>
            ) : null}
        </>
    );
}

const styles = StyleSheet.create({
    hint: { ...typeScale.caption, color: colors.text.secondary },
    option: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: MIN_TOUCH_TARGET },
    optionText: { ...typeScale.body, color: colors.text.primary, flex: 1 },
    text: {
        minHeight: 88,
        borderWidth: 1,
        borderColor: colors.border.subtle,
        borderRadius: radii.card,
        backgroundColor: colors.fill.input,
        padding: space.md,
        ...typeScale.body,
        color: colors.text.primary,
        textAlignVertical: 'top',
    },
});
