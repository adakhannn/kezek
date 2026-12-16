import { forwardRef, type ReactNode } from 'react';
import {
    StyleSheet,
    Text,
    TextInput,
    View,
    type StyleProp,
    type TextInputProps,
    type TextStyle,
    type ViewStyle,
} from 'react-native';

import { colors } from '../../constants/colors';
import { FONT_FAMILY } from '../../constants/theme';

type InputProps = TextInputProps & {
    label?: string;
    error?: string;
    helperText?: string;
    size?: 'sm' | 'md' | 'lg';
    containerStyle?: StyleProp<ViewStyle>;
    inputContainerStyle?: StyleProp<ViewStyle>;
    style?: StyleProp<TextStyle>;
    leadingIcon?: ReactNode;
    trailingIcon?: ReactNode;
    /** A unit or sign inside the field, before the value ("+996"). */
    prefix?: string;
    /** Tapping the prefix ("+996" looks like a part of the field): focus the field. */
    onPrefixPress?: () => void;
    /** A unit inside the field, after the value ("сом", "мин", "%"). */
    suffix?: string;
    /** Marks the label with an asterisk. */
    required?: boolean;
};

const Input = forwardRef<TextInput, InputProps>(function Input({
    label,
    error,
    helperText,
    size = 'md',
    containerStyle,
    inputContainerStyle,
    leadingIcon,
    trailingIcon,
    prefix,
    onPrefixPress,
    suffix,
    required,
    style,
    ...props
}: InputProps, ref) {
    const sizeStyle = size === 'sm' ? styles.inputSm : size === 'lg' ? styles.inputLg : styles.inputMd;
    const editable = props.editable !== false;
    const accessibilityState = {
        ...props.accessibilityState,
        disabled: !editable,
        invalid: Boolean(error),
    };

    return (
        <View style={[styles.container, containerStyle]}>
            {label ? <Text style={styles.label}>{label}{required ? <Text style={styles.required}> *</Text> : null}</Text> : null}
            <View
                style={[
                    styles.inputContainer,
                    sizeStyle,
                    error && styles.inputContainerError,
                    !editable && styles.inputContainerReadOnly,
                    props.multiline && styles.inputContainerMultiline,
                    inputContainerStyle,
                ]}
            >
                {leadingIcon ? <View style={styles.iconWrap}>{leadingIcon}</View> : null}
                {prefix ? <Text style={[styles.affix, onPrefixPress && styles.affixPressable]} onPress={onPrefixPress} suppressHighlighting importantForAccessibility="no">{prefix}</Text> : null}
                <TextInput
                    ref={ref}
                    {...props}
                    style={[styles.input, props.multiline && styles.inputMultiline, style]}
                    placeholderTextColor={colors.text.tertiary}
                    selectionColor={colors.interactive.focusRing}
                    accessibilityLabel={props.accessibilityLabel ?? ([label, suffix].filter(Boolean).join(', ') || props.placeholder)}
                    accessibilityHint={props.accessibilityHint ?? error ?? helperText}
                    accessibilityState={accessibilityState}
                />
                {suffix ? <Text style={styles.affix} importantForAccessibility="no">{suffix}</Text> : null}
                {trailingIcon ? <View style={styles.iconWrap}>{trailingIcon}</View> : null}
            </View>
            {error ? (
                <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
                    {error}
                </Text>
            ) : null}
            {helperText && !error ? <Text style={styles.helperText}>{helperText}</Text> : null}
        </View>
    );
});

export default Input;

const styles = StyleSheet.create({
    container: {
        marginBottom: colors.layout.space4,
        width: '100%',
    },
    label: {
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        fontWeight: '500',
        color: colors.text.secondary,
        marginBottom: 6,
    },
    inputContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: colors.border.light,
        borderRadius: colors.layout.radiusMd,
        backgroundColor: colors.surface.card,
        paddingHorizontal: colors.layout.space4,
        gap: colors.layout.space2,
    },
    inputSm: {
        minHeight: 42,
        paddingVertical: 8,
    },
    inputMd: {
        minHeight: 48,
        paddingVertical: 10,
    },
    inputLg: {
        minHeight: 54,
        paddingVertical: 12,
    },
    inputContainerError: {
        borderColor: colors.status.danger,
    },
    inputContainerReadOnly: {
        backgroundColor: colors.surface.elevated,
    },
    required: {
        color: colors.status.danger,
    },
    inputContainerMultiline: {
        alignItems: 'flex-start',
        minHeight: 104,
    },
    inputMultiline: {
        minHeight: 80,
        textAlignVertical: 'top',
    },
    affix: {
        fontFamily: FONT_FAMILY,
        fontSize: 15,
        fontWeight: '500',
        color: colors.text.tertiary,
    },
    // The same size as the value next to it, and tall enough to tap.
    affixPressable: {
        fontSize: 16,
        fontWeight: '400',
        color: colors.text.secondary,
        paddingVertical: 12,
        marginVertical: -12,
    },
    iconWrap: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    input: {
        flex: 1,
        fontFamily: FONT_FAMILY,
        fontSize: 16,
        color: colors.text.primary,
        paddingVertical: 0,
    },
    error: {
        fontFamily: FONT_FAMILY,
        fontSize: 12,
        color: colors.status.danger,
        marginTop: 6,
    },
    helperText: {
        fontFamily: FONT_FAMILY,
        fontSize: 12,
        color: colors.text.secondary,
        marginTop: 6,
    },
});
