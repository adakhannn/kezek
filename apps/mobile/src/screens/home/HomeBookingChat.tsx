import { useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';

import { VoiceButton } from '../../components/assistant/VoiceButton';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import MotionPressable from '../../components/ui/MotionPressable';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { getErrorMessage } from '../../lib/errors';
import { withVoice } from '../../lib/voiceMessages';
import { shortAddress } from '../../utils/address';
import { CLIENT_CHAT_LIMITS, fetchHomeChatStatus, findHomeChatPlaces, type HomeChatAnswer, type HomeChatPlace } from '../business/chat/clientChatApi';

const FOUND_KEYS = {
    found: 'clientChat.home.previous.found', none: 'clientChat.home.previous.none', sign_in: 'clientChat.home.previous.signIn',
} as const;
/** The server joins the branches' addresses with «; ». */
const shortAddresses = (value: string) => value.split(';').map(shortAddress).filter(Boolean).join('; ');
type Result = ({ kind: 'places'; text: string } & HomeChatAnswer) | { kind: 'error'; message: string };

/**
 * «Напишите, куда и когда хотите записаться» (docs/assistant/ASSISTANT.md §v6), the website's HomeBookingChat: the
 * person's own words find the businesses with the booking chat on, the chosen one's chat goes on from them. Shown only
 * when there is such a business; a failed check shows nothing.
 */
export function HomeBookingChat({ onOpenPlace }: { onOpenPlace: (place: HomeChatPlace, text: string) => void }) {
    const { t } = useLanguage();
    const status = useQuery({ queryKey: ['home-chat'], queryFn: fetchHomeChatStatus, retry: false, staleTime: 5 * 60_000 });
    const [input, setInput] = useState('');
    const [voiceNote, setVoiceNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    if (status.data !== true) return null;

    const find = async () => {
        const text = input.trim();
        if (!text || busy) return;
        // The answer is written under the field: an open keyboard would cover it.
        Keyboard.dismiss();
        setBusy(true);
        setResult(null);
        setVoiceNote('');
        try {
            setResult({ kind: 'places', ...await findHomeChatPlaces(text), text });
        } catch (error) {
            setResult({ kind: 'error', message: getErrorMessage(error, t('clientChat.home.error'), t) });
        } finally {
            setBusy(false);
        }
    };

    return (
        <View style={styles.card} testID="home-chat">
            <Text style={styles.title} accessibilityRole="header">{t('clientChat.home.title')}</Text>
            <Input
                value={input}
                onChangeText={(value) => setInput(value.slice(0, CLIENT_CHAT_LIMITS.maxMessageChars))}
                placeholder={t('clientChat.home.placeholder')}
                accessibilityLabel={t('clientChat.home.label')}
                maxLength={CLIENT_CHAT_LIMITS.maxMessageChars}
                multiline
                containerStyle={styles.input}
                testID="home-chat-input"
            />
            {voiceNote ? <Text style={styles.caption} accessibilityLiveRegion="polite" testID="home-chat-voice-note">{voiceNote}</Text> : null}
            <View style={styles.actions}>
                <VoiceButton
                    onText={(text) => setInput((typed) => withVoice(typed, text, CLIENT_CHAT_LIMITS.maxMessageChars))}
                    onNote={setVoiceNote}
                    disabled={busy}
                    labelled
                />
                <View style={styles.send}>
                    <Button
                        title={t(busy ? 'clientChat.home.searching' : 'clientChat.home.send')}
                        onPress={() => void find()}
                        loading={busy}
                        disabled={busy || !input.trim()}
                        fullWidth
                        testID="home-chat-send"
                    />
                </View>
            </View>
            <Text style={styles.caption}>{t('clientChat.home.smallPrint')}</Text>
            {result?.kind === 'error' || (result?.kind === 'places' && result.places.length === 0) ? (
                <Text style={styles.body} accessibilityLiveRegion="polite" testID="home-chat-note">
                    {result.kind === 'error' ? result.message : t('clientChat.home.none')}
                </Text>
            ) : null}
            {result?.kind === 'places' && result.places.length > 0 ? (
                <View accessibilityLiveRegion="polite">
                    <Text style={styles.caption}>{t(result.previous ? FOUND_KEYS[result.previous] : 'clientChat.home.found')}</Text>
                    {result.places.map((place) => (
                        <MotionPressable
                            key={place.slug}
                            scale="subtle"
                            onPress={() => onOpenPlace(place, result.text)}
                            accessibilityRole="button"
                            accessibilityLabel={t('clientChat.home.choose', { name: place.name })}
                            style={styles.place}
                            testID={`home-chat-place-${place.slug}`}
                        >
                            <View style={styles.placeText}>
                                <Text style={styles.name}>{place.name}</Text>
                                {place.address ? <Text style={styles.caption}>{shortAddresses(place.address)}</Text> : null}
                            </View>
                            <Ionicons name="chevron-forward" size={20} color={colors.text.tertiary} />
                        </MotionPressable>
                    ))}
                </View>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    card: { gap: space.sm, padding: space.md, borderRadius: radii.card, backgroundColor: colors.surface.card },
    title: { ...typeScale.headline, color: colors.text.primary },
    input: { marginBottom: 0 },
    actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    send: { flex: 1 },
    caption: { ...typeScale.caption, color: colors.text.secondary },
    body: { ...typeScale.body, color: colors.text.primary },
    place: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
    placeText: { flex: 1, gap: space.xxs },
    name: { ...typeScale.bodyStrong, color: colors.text.primary },
});
