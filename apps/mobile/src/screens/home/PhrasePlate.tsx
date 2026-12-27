import { useState, type ReactNode } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';

import Button from '../../components/ui/Button';
import MotionPressable from '../../components/ui/MotionPressable';
import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import { useLanguage } from '../../i18n';
import { getErrorMessage } from '../../lib/errors';
import { shortAddress } from '../../utils/address';
import { CLIENT_CHAT_LIMITS, fetchHomeChatStatus, findHomeChatPlaces, type HomeChatAnswer, type HomeChatPlace } from '../business/chat/clientChatApi';

import { messageStyles, plateStyles } from './homeScreenStyles';

/** The place found for the person's words, and the words its chat goes on from. */
export type OpenFoundPlace = (place: HomeChatPlace, text: string) => void;
type Result = ({ kind: 'places' } & HomeChatAnswer) | { kind: 'error'; message: string };

/** «The same place as last time»: the answer's `previous`. */
const FOUND_KEYS = {
    found: 'clientChat.home.previous.found', none: 'clientChat.home.previous.none', sign_in: 'clientChat.home.previous.signIn',
} as const;

/** The server joins the branches' addresses with «; ». */
const shortAddresses = (value: string) => value.split(';').map(shortAddress).filter(Boolean).join('; ');

/**
 * «Подобрать место по этой фразе?» (docs/assistant/ASSISTANT.md §v6): the words that no place, service or street answers go to the booking
 * chat, and the chosen place's chat goes on from the same words. Asked only when somebody has written such a phrase; while the chat is off,
 * or its state is not known, the ordinary message stands here (`otherwise`).
 */
export function PhrasePlate({ q, onShowAll, onOpenPlace, otherwise }: {
    q: string;
    onShowAll: () => void;
    onOpenPlace: OpenFoundPlace;
    otherwise: ReactNode;
}) {
    const { t } = useLanguage();
    const text = q.slice(0, CLIENT_CHAT_LIMITS.maxMessageChars);
    const enabled = useQuery({ queryKey: ['home-chat'], queryFn: fetchHomeChatStatus, retry: false, staleTime: 5 * 60_000 });
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    if (enabled.data !== true) return otherwise;

    const find = async () => {
        // The answer is written under the field: an open keyboard would cover it.
        Keyboard.dismiss();
        setBusy(true);
        setResult(null);
        try {
            setResult({ kind: 'places', ...await findHomeChatPlaces(text) });
        } catch (error) {
            setResult({ kind: 'error', message: getErrorMessage(error, t('clientChat.home.error'), t) });
        } finally {
            setBusy(false);
        }
    };

    const places = result?.kind === 'places' ? result.places : [];
    const answer = result?.kind === 'error'
        ? result.message
        : result && places.length === 0
            ? t('clientChat.home.none')
            : result ? t(result.previous ? FOUND_KEYS[result.previous] : 'clientChat.home.found') : null;
    return (
        <View style={messageStyles.message} testID="home-phrase">
            <Text style={messageStyles.title} accessibilityRole="header">{t('home.phrase.title')}</Text>
            <Text style={messageStyles.text}>{t('home.phrase.text', { q: text })}</Text>
            {places.length === 0 ? (
                <View style={messageStyles.actions}>
                    <Button title={t(busy ? 'clientChat.home.searching' : 'home.phrase.find')} onPress={() => void find()} loading={busy} testID="home-phrase-find" />
                    <Button title={t('home.none.showAll')} onPress={onShowAll} variant="outline" testID="home-show-all" />
                </View>
            ) : null}
            {answer ? <Text style={[messageStyles.text, styles.answer]} accessibilityLiveRegion="polite" testID="home-phrase-answer">{answer}</Text> : null}
            {places.map((place) => (
                <MotionPressable
                    key={place.slug}
                    scale="subtle"
                    onPress={() => onOpenPlace(place, text)}
                    accessibilityRole="link"
                    accessibilityLabel={t('clientChat.home.choose', { name: place.name })}
                    style={styles.place}
                    testID={`home-phrase-place-${place.slug}`}
                >
                    <Text style={styles.name}>{place.name}</Text>
                    {place.address ? <Text style={plateStyles.small}>{shortAddresses(place.address)}</Text> : null}
                </MotionPressable>
            ))}
        </View>
    );
}

const styles = StyleSheet.create({
    answer: { marginTop: space.md },
    place: {
        minHeight: MIN_TOUCH_TARGET,
        justifyContent: 'center',
        marginTop: space.sm,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: radii.md,
        backgroundColor: colors.surface.elevated,
    },
    name: { ...typeScale.bodyStrong, color: colors.text.primary },
});
