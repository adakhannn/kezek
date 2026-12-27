import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { HOME_SEARCH_MAX } from '@shared-client/homePlates';

import { VoiceButton } from '../../components/assistant/VoiceButton';
import MotionPressable from '../../components/ui/MotionPressable';
import { colors } from '../../constants/colors';
import { typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { withVoice } from '../../lib/voiceMessages';

import { HOME } from './homeScreenStyles';

/** After this pause in typing the list below answers. */
const PAUSE_MS = 350;
/** On a narrower phone the words «Услуга или название» need the place of the picture before them. */
const PICTURE_FROM_WIDTH = 360;

/**
 * The search of the home screen (direction §3.4): the list under it answers while somebody types; «Найти» on the keyboard answers at once.
 * Words can be said instead of typed.
 */
export function HomeSearchField({ q, onSearch, onNote, onFocus }: {
    /** The words the list stands on. */
    q: string;
    onSearch: (query: string) => void;
    /** A hint of the microphone; '' clears it. */
    onNote: (note: string) => void;
    onFocus: () => void;
}) {
    const { t } = useLanguage();
    const pictured = useWindowDimensions().width >= PICTURE_FROM_WIDTH;
    const input = useRef<TextInput | null>(null);
    const [typed, setTyped] = useState(q);
    const [focused, setFocused] = useState(false);
    // The words this field asked last. Any other change of `q` came from outside («Показать все»): the field follows it.
    const [asked, setAsked] = useState(q);
    const [seen, setSeen] = useState(q);
    if (q !== seen) {
        setSeen(q);
        if (q !== asked) {
            setAsked(q);
            setTyped(q);
        }
    }

    const wanted = typed.trim();
    const ask = useCallback((query: string) => {
        setAsked(query);
        onSearch(query);
    }, [onSearch]);

    useEffect(() => {
        // One letter fits half of the list: the next one is on its way, and «Найти» still asks.
        if (wanted === asked || wanted.length === 1) return;
        const timer = setTimeout(() => ask(wanted), PAUSE_MS);
        return () => clearTimeout(timer);
    }, [ask, asked, wanted]);

    const submit = () => {
        if (wanted !== asked) ask(wanted);
        Keyboard.dismiss();
    };

    return (
        <View style={[styles.field, focused ? styles.focused : null]}>
            {pictured ? <Ionicons name="search" size={20} color={colors.text.secondary} style={styles.icon} /> : null}
            <TextInput
                ref={input}
                value={typed}
                onChangeText={setTyped}
                onFocus={() => {
                    setFocused(true);
                    onFocus();
                }}
                onBlur={() => setFocused(false)}
                maxLength={HOME_SEARCH_MAX}
                placeholder={t('home.search.placeholder')}
                placeholderTextColor={colors.text.secondary}
                accessibilityLabel={t('home.search.label')}
                returnKeyType="search"
                onSubmitEditing={submit}
                autoCorrect={false}
                selectionColor={colors.home.sign}
                style={[styles.input, pictured ? null : styles.inputAlone]}
                testID="home-search"
            />
            {typed ? (
                <MotionPressable
                    scale="small"
                    onPress={() => {
                        setTyped('');
                        if (asked !== '') ask('');
                        input.current?.focus();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('home.search.clear')}
                    style={styles.clear}
                    testID="home-search-clear"
                >
                    <Ionicons name="close" size={22} color={colors.text.primary} />
                </MotionPressable>
            ) : (
                <VoiceButton plain onText={(text) => setTyped((words) => withVoice(words, text, HOME_SEARCH_MAX))} onNote={onNote} />
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    field: {
        flex: 1,
        height: HOME.controlHeight,
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: HOME.controlRadius,
        borderWidth: 2,
        borderColor: colors.home.field,
        backgroundColor: colors.home.field,
    },
    focused: { borderColor: colors.home.sign },
    icon: { marginLeft: 13 },
    input: { ...typeScale.body, flex: 1, height: '100%', lineHeight: undefined, fontSize: 16, paddingLeft: 11, paddingRight: 4, paddingVertical: 0, color: colors.text.primary },
    inputAlone: { paddingLeft: 13 },
    clear: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
