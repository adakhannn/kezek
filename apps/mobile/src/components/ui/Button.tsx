import { useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, type TextStyle, type ViewStyle } from 'react-native';

import { colors } from '../../constants/colors';
import { radii, typeScale } from '../../constants/theme';
import MotionPressable from './MotionPressable';

/**
 * Direction C buttons (docs/design/CLIENT_DESIGN_DIRECTION.md §3.9). `primary` is ink — the one
 * filled action of a screen (DC1: on staff and owner screens too). `outline` = surface with a
 * hairline-strong ring and ink text; `secondary` = raised fill with a hairline (staff/owner forms);
 * `ghost` = ink text only; `dangerText` = a destructive text action («Отменить запись»);
 * `danger` = a filled destructive confirm (dialogs only). Icons passed in should use
 * `colors.accent.onFill` on a primary button and `colors.text.primary` elsewhere.
 */
type ButtonProps = {
    title: string;
    onPress: () => void;
    variant?:
        | 'primary'
        | 'secondary'
        | 'outline'
        | 'ghost'
        | 'danger'
        | 'dangerText'
        | 'authTelegram';
    size?: 'sm' | 'md' | 'lg';
    loading?: boolean;
    disabled?: boolean;
    fullWidth?: boolean;
    leadingIcon?: ReactNode;
    trailingIcon?: ReactNode;
    style?: ViewStyle;
    textStyle?: TextStyle;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    testID?: string;
};

export default function Button({
    title,
    onPress,
    variant = 'primary',
    size = 'md',
    loading = false,
    disabled = false,
    fullWidth = false,
    leadingIcon,
    trailingIcon,
    style,
    textStyle,
    accessibilityLabel,
    accessibilityHint,
    testID,
}: ButtonProps) {
    const [pressed, setPressed] = useState(false);
    const isDisabled = disabled || loading;
    const sizeStyle = size === 'sm' ? styles.buttonSm : size === 'lg' ? styles.buttonLg : styles.buttonMd;
    const textSizeStyle = size === 'sm' ? styles.textSm : size === 'lg' ? styles.textLg : styles.textMd;

    const textStyles = [
        styles.text,
        textSizeStyle,
        variant === 'primary' && styles.primaryText,
        variant === 'primary' && disabled && !loading && styles.primaryTextDisabled,
        variant === 'secondary' && styles.secondaryText,
        variant === 'outline' && styles.outlineText,
        variant === 'ghost' && styles.ghostText,
        variant === 'danger' && styles.dangerText,
        variant === 'dangerText' && styles.dangerTextOnly,
        variant === 'authTelegram' && styles.authTelegramText,
        textStyle,
    ];

    const spinnerColor =
        variant === 'primary'
            ? colors.accent.onFill
            : variant === 'danger'
              ? colors.text.dangerButton
              : variant === 'dangerText'
                ? colors.tone.danger.fg
                : variant === 'authTelegram'
                  ? colors.auth.telegramButtonText
                  : colors.text.primary;

    const content = (
        <View style={styles.content}>
            {leadingIcon && !loading ? (
                <View
                    style={styles.iconWrap}
                    accessible={false}
                    importantForAccessibility="no-hide-descendants"
                >
                    {leadingIcon}
                </View>
            ) : null}
            {/* The label stays while loading; the spinner sits in front of it without changing the width. */}
            <View style={styles.labelWrap}>
                {loading ? (
                    <ActivityIndicator
                        size="small"
                        color={spinnerColor}
                        style={styles.spinner}
                        testID={testID ? `${testID}-spinner` : undefined}
                    />
                ) : null}
                {/* A label never breaks mid-word: it stays on one line and shrinks a little if it must. */}
                <Text style={textStyles} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{title}</Text>
            </View>
            {!loading && trailingIcon ? (
                <View
                    style={styles.iconWrap}
                    accessible={false}
                    importantForAccessibility="no-hide-descendants"
                >
                    {trailingIcon}
                </View>
            ) : null}
        </View>
    );

    if (variant === 'primary') {
        // Direction C: one ink primary everywhere (no gradient). A disabled one is plainly grey.
        const greyedOut = disabled && !loading;
        return (
            <MotionPressable
                onPress={onPress}
                onPressIn={() => setPressed(true)}
                onPressOut={() => setPressed(false)}
                disabled={isDisabled}
                accessibilityLabel={accessibilityLabel ?? title}
                accessibilityHint={accessibilityHint}
                testID={testID}
                accessibilityState={{ disabled: isDisabled, busy: loading }}
                style={[
                    styles.button,
                    sizeStyle,
                    styles.primary,
                    pressed && !isDisabled ? styles.primaryPressed : null,
                    greyedOut ? styles.primaryDisabled : null,
                    fullWidth && styles.fullWidth,
                    style,
                ]}
            >
                {content}
            </MotionPressable>
        );
    }

    const buttonStyle = [
        styles.button,
        sizeStyle,
        fullWidth && styles.fullWidth,
        variant === 'secondary' && styles.secondary,
        variant === 'outline' && styles.outline,
        variant === 'ghost' && styles.ghost,
        variant === 'danger' && styles.danger,
        variant === 'dangerText' && styles.ghost,
        variant === 'authTelegram' && styles.authTelegram,
        isDisabled && styles.disabled,
        style,
    ];

    return (
        <MotionPressable
            style={buttonStyle}
            onPress={onPress}
            disabled={isDisabled}
            accessibilityLabel={accessibilityLabel ?? title}
            accessibilityHint={accessibilityHint}
            testID={testID}
            accessibilityState={{ disabled: isDisabled, busy: loading }}
        >
            {content}
        </MotionPressable>
    );
}

const styles = StyleSheet.create({
    button: {
        borderRadius: radii.card,
        // The ring of `outline` and `secondary`, unseen here: next to each other all the buttons are equally high.
        borderWidth: 1,
        borderColor: 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: colors.layout.space6,
    },
    buttonSm: {
        minHeight: 44,
        paddingVertical: 10,
        paddingHorizontal: colors.layout.space3,
    },
    buttonMd: {
        minHeight: 48,
        paddingVertical: 14,
    },
    buttonLg: {
        minHeight: 54,
        paddingVertical: 16,
    },
    fullWidth: {
        width: '100%',
    },
    primary: {
        backgroundColor: colors.accent.fill,
    },
    primaryPressed: {
        backgroundColor: colors.accent.fillPressed,
    },
    primaryDisabled: {
        backgroundColor: colors.surface.elevated,
    },
    secondary: {
        backgroundColor: colors.surface.elevated,
        borderColor: colors.border.subtle,
    },
    outline: {
        backgroundColor: colors.surface.card,
        borderColor: colors.border.light,
    },
    ghost: {
        backgroundColor: 'transparent',
    },
    danger: {
        backgroundColor: colors.status.danger,
    },
    authTelegram: {
        backgroundColor: colors.auth.telegramButtonBackground,
        borderColor: colors.auth.telegramButtonBorder,
    },
    disabled: {
        opacity: colors.interactive.disabledOpacity,
    },
    content: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: colors.layout.space2,
    },
    iconWrap: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    labelWrap: {
        flexShrink: 1,
        justifyContent: 'center',
    },
    spinner: {
        position: 'absolute',
        right: '100%',
        marginRight: colors.layout.space2,
    },
    text: {
        ...typeScale.button,
    },
    textSm: {
        fontSize: 14,
    },
    textMd: {},
    textLg: {
        fontSize: 16,
        lineHeight: 22,
    },
    primaryTextDisabled: {
        color: colors.text.tertiary,
    },
    primaryText: {
        color: colors.accent.onFill,
    },
    secondaryText: {
        color: colors.text.primary,
    },
    outlineText: {
        color: colors.text.primary,
    },
    ghostText: {
        color: colors.accent.text,
    },
    dangerText: {
        color: colors.text.dangerButton,
    },
    dangerTextOnly: {
        color: colors.tone.danger.fg,
    },
    authTelegramText: {
        color: colors.auth.telegramButtonText,
    },
});
