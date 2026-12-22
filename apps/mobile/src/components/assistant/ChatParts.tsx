import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { MIN_TOUCH_TARGET } from '../../constants/accessibility';
import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import ChatText from '../ChatText';
import MotionPressable from '../ui/MotionPressable';

/**
 * Pieces shared by the two AI chats (owner «Помощник», client «Записаться в чате»): a message, the suggestion chips
 * and the status line («Смотрю отчёт…»). The website draws the same parts in AssistantPageClient and ClientBookingChat.
 */
export function ChatMessageBubble({ role, author, text, children, testID }: {
    role: 'user' | 'assistant';
    /** «Вы» / «Помощник» / «Чат салона»: shown above the text and read by screen readers. */
    author: string;
    text: string;
    children?: ReactNode;
    testID?: string;
}) {
    const mine = role === 'user';
    return (
        <View style={[styles.bubble, mine ? styles.mine : styles.theirs]} testID={testID}>
            <Text style={styles.author}>{author}</Text>
            {text ? (mine ? <Text style={styles.text}>{text}</Text> : <ChatText text={text} />) : null}
            {children}
        </View>
    );
}

export function SuggestionChips({ items, onPick, disabled, testID }: {
    items: readonly string[];
    onPick: (text: string) => void;
    disabled?: boolean;
    testID: string;
}) {
    return (
        <View style={styles.chips} testID={testID}>
            {items.map((item, index) => (
                <View key={item} style={styles.chipCell}>
                    <MotionPressable
                        onPress={() => onPick(item)}
                        disabled={disabled}
                        accessibilityRole="button"
                        accessibilityLabel={item}
                        accessibilityState={{ disabled: !!disabled }}
                        scale="small"
                        style={[styles.chip, disabled ? styles.chipDisabled : null]}
                        testID={`${testID}-${index}`}
                    >
                        <Text style={styles.chipText}>{item}</Text>
                    </MotionPressable>
                </View>
            ))}
        </View>
    );
}

/** «Отправить» / «Остановить» as an icon the size of the microphone: the words left the message field no room. */
export function ChatSendButton({ label, stop, onPress, disabled, testID }: {
    label: string;
    stop: boolean;
    onPress: () => void;
    disabled: boolean;
    testID: string;
}) {
    return (
        <MotionPressable
            scale="small"
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            style={[styles.send, disabled ? styles.chipDisabled : null]}
            testID={testID}
        >
            <Ionicons name={stop ? 'stop' : 'arrow-up'} size={22} color={colors.accent.onFill} />
        </MotionPressable>
    );
}

export function ChatStatusLine({ text, testID }: { text: string; testID: string }) {
    return (
        <Text style={styles.status} accessibilityLiveRegion="polite" testID={testID}>{text}</Text>
    );
}

const styles = StyleSheet.create({
    send: {
        width: 48, height: 48, alignItems: 'center', justifyContent: 'center',
        borderRadius: radii.lg, backgroundColor: colors.accent.fill,
    },
    bubble: { gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radii.card },
    mine: { alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: colors.surface.elevated },
    theirs: { alignSelf: 'stretch', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border.subtle, backgroundColor: colors.surface.card },
    author: { ...typeScale.label, color: colors.text.secondary },
    text: { ...typeScale.body, color: colors.text.primary },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    chipCell: { maxWidth: '100%' },
    chip: {
        minHeight: MIN_TOUCH_TARGET,
        justifyContent: 'center',
        paddingHorizontal: space.md,
        paddingVertical: space.sm,
        borderRadius: radii.xl,
        borderWidth: 1,
        borderColor: colors.border.light,
        backgroundColor: colors.surface.card,
    },
    chipDisabled: { opacity: colors.interactive.disabledOpacity },
    chipText: { ...typeScale.callout, color: colors.text.primary },
    status: { ...typeScale.caption, color: colors.text.secondary },
});
