import { useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, type TextStyle, type ViewStyle } from 'react-native';

import { colors } from '../../constants/colors';
import { FONT_FAMILY } from '../../constants/theme';
import MotionPressable from './MotionPressable';

type ButtonProps = {
    title: string;
    onPress: () => void;
    variant?:
        | 'primary'
        | 'secondary'
        | 'outline'
        | 'ghost'
        | 'danger'
        | 'authNeutral'
        | 'authTelegram'
        | 'authWhatsApp';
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
        variant === 'authNeutral' && styles.authNeutralText,
        variant === 'authTelegram' && styles.authTelegramText,
        variant === 'authWhatsApp' && styles.authWhatsAppText,
        textStyle,
    ];

    const spinnerColor =
        variant === 'primary'
            ? colors.accent.onFill
            : variant === 'danger'
              ? colors.text.dangerButton
              : variant === 'authWhatsApp'
                ? colors.auth.whatsAppButtonText
                : variant === 'authTelegram'
                  ? colors.auth.telegramButtonText
                  : colors.accent.text;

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
        // D2: one solid accent primary everywhere (no gradient). A disabled one is plainly grey.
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
        variant === 'authNeutral' && styles.authNeutral,
        variant === 'authTelegram' && styles.authTelegram,
        variant === 'authWhatsApp' && styles.authWhatsApp,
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
        borderRadius: colors.layout.radiusMd,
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
        backgroundColor: colors.surface.emphasis,
        borderWidth: 1,
        borderColor: colors.border.subtle,
    },
    outline: {
        backgroundColor: 'transparent',
        borderWidth: 1,
        borderColor: colors.border.light,
    },
    ghost: {
        backgroundColor: 'transparent',
    },
    danger: {
        backgroundColor: colors.status.danger,
        ...colors.shadow.sm,
    },
    authNeutral: {
        backgroundColor: colors.auth.googleButtonBackground,
        borderWidth: 1,
        borderColor: colors.auth.googleButtonBorder,
    },
    authTelegram: {
        backgroundColor: colors.auth.telegramButtonBackground,
        borderWidth: 1,
        borderColor: colors.auth.telegramButtonBorder,
    },
    authWhatsApp: {
        backgroundColor: colors.auth.whatsAppButtonBackground,
        borderWidth: 1,
        borderColor: colors.auth.whatsAppButtonBorder,
        ...colors.shadow.md,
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
        fontFamily: FONT_FAMILY,
        fontWeight: '600',
    },
    textSm: {
        fontSize: 14,
    },
    textMd: {
        fontSize: 16,
    },
    textLg: {
        fontSize: 17,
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
        color: colors.text.secondary,
    },
    dangerText: {
        color: colors.text.dangerButton,
    },
    authNeutralText: {
        color: colors.text.primary,
    },
    authTelegramText: {
        color: colors.auth.telegramButtonText,
    },
    authWhatsAppText: {
        color: colors.auth.whatsAppButtonText,
    },
});
