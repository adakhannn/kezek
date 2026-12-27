import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { MIN_TOUCH_TARGET } from '../constants/accessibility';
import { colors } from '../constants/colors';
import { radii, space, typeScale } from '../constants/theme';
import { LOCALES, useLanguage } from '../i18n';
import { LANGUAGE_NAMES } from '../i18n/dictionaries/languageNames';
import ListRow, { ListGroup } from './ui/ListRow';
import { RadioRow } from './ui/SelectionRow';
import Sheet from './ui/Sheet';

/** The three languages, each by its own name. One tap picks and closes. */
function LanguageSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
    const { locale, setLocale, t } = useLanguage();
    return (
        <Sheet visible={visible} onClose={onClose} title={t('common.language.title')} testID="language-sheet">
            <View accessibilityRole="radiogroup" accessibilityLabel={t('common.language.title')}>
                {LOCALES.map((code) => (
                    <RadioRow
                        key={code}
                        label={LANGUAGE_NAMES[code]}
                        selected={code === locale}
                        onSelect={() => {
                            setLocale(code);
                            onClose();
                        }}
                        testID={`language-option-${code}`}
                    />
                ))}
            </View>
        </Sheet>
    );
}

/**
 * The language control, as in the website's header: a globe and the current language by its own name,
 * opening the list. The globe is for someone who cannot read the screen. In the Home header (signed in
 * and out) and on the sign-in screen. `color`: the globe and the name where the header is not the page's colour.
 */
export function LanguageSwitcher({ style, color }: { style?: StyleProp<ViewStyle>; color?: string }) {
    const { locale, t } = useLanguage();
    const [open, setOpen] = useState(false);
    return (
        <>
            <Pressable
                onPress={() => setOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={`${t('common.language.title')}: ${LANGUAGE_NAMES[locale]}`}
                accessibilityState={{ expanded: open }}
                style={({ pressed }) => [styles.button, pressed ? styles.pressed : null, style]}
                testID="language-switcher"
            >
                <Ionicons name="globe-outline" size={20} color={color ?? colors.text.secondary} />
                {/* Capped: in the Home header it stands between the wordmark and «Войти» on a 320 dp phone. */}
                <Text style={[styles.name, color ? { color } : null]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{LANGUAGE_NAMES[locale]}</Text>
            </Pressable>
            <LanguageSheet visible={open} onClose={() => setOpen(false)} />
        </>
    );
}

/** The same choice as a settings row of Profile. */
export function LanguageRow() {
    const { locale, t } = useLanguage();
    const [open, setOpen] = useState(false);
    return (
        <>
            <ListGroup>
                <ListRow
                    icon="globe-outline"
                    iconTone="neutral"
                    title={t('common.language.title')}
                    subtitle={t('common.language.hint')}
                    value={LANGUAGE_NAMES[locale]}
                    onPress={() => setOpen(true)}
                    testID="profile-language"
                />
            </ListGroup>
            <LanguageSheet visible={open} onClose={() => setOpen(false)} />
        </>
    );
}

const styles = StyleSheet.create({
    button: {
        minHeight: MIN_TOUCH_TARGET,
        minWidth: MIN_TOUCH_TARGET,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        paddingHorizontal: space.sm,
        borderRadius: radii.md,
    },
    pressed: { opacity: colors.interactive.pressedOpacity },
    name: { ...typeScale.callout, color: colors.text.primary },
});
