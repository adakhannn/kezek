import type { StaffChatMessage } from '@shared-client/clientChat';
import { StyleSheet, Text, View } from 'react-native';

import { colors } from '../../constants/colors';
import { typeScale } from '../../constants/theme';
import { useLanguage, type Locale } from '../../i18n';
import { formatDayMonth } from '../../lib/assistant/draftFormat';
import { ChatMessageBubble } from './ChatParts';

/** «14:05» today, «18 декабря, 14:05» earlier: the phone's own clock. */
export function staffChatTime(at: string, locale: Locale, now = new Date()): string {
    const date = new Date(at);
    if (Number.isNaN(date.getTime())) return '';
    const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    if (date.toDateString() === now.toDateString()) return time;
    return [formatDayMonth(at, locale), time].filter(Boolean).join(', ');
}

/**
 * The messages of a conversation with the people of a business (docs/assistant/ASSISTANT.md §v7), the website's
 * StaffChatMessages. side: whose screen it is, so their own messages are on the right.
 */
export function StaffChatMessages({ messages, side }: { messages: StaffChatMessage[]; side: 'client' | 'staff' }) {
    const { t, locale } = useLanguage();
    const firstLive = messages.findIndex((message) => !message.before_call);
    return (
        <>
            {messages.map((message, index) => {
                const mine = side === 'client' ? message.author === 'client' : message.author === 'staff';
                const author = message.author === 'assistant' ? t('clientChat.staff.bot')
                    : message.author === 'staff' ? (message.name || t('clientChat.staff.person'))
                        : t(side === 'client' ? 'clientChat.you' : 'clientChat.staff.client');
                return (
                    <View key={message.id} style={styles.item}>
                        {index === firstLive && index > 0 ? <Text style={styles.called}>{t('clientChat.staff.called')}</Text> : null}
                        <ChatMessageBubble
                            role={mine ? 'user' : 'assistant'}
                            author={`${author} · ${staffChatTime(message.at, locale)}`}
                            text={message.text}
                            testID={`staff-chat-message-${index}`}
                        />
                    </View>
                );
            })}
        </>
    );
}

const styles = StyleSheet.create({
    item: { alignSelf: 'stretch' },
    called: { ...typeScale.caption, color: colors.text.tertiary, textAlign: 'center', marginBottom: 8 },
});
