import { useRoute, type RouteProp } from '@react-navigation/native';
import { STAFF_CHAT_LIMITS, staffChatLastAt, staffChatPollMs, type StaffChatThread } from '@shared-client/clientChat';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Text } from 'react-native';

import { StaffChatMessages } from '../../../components/assistant/StaffChatMessages';
import ActionBar from '../../../components/ui/ActionBar';
import Button from '../../../components/ui/Button';
import FeedbackBanner from '../../../components/ui/FeedbackBanner';
import FormField from '../../../components/ui/FormField';
import Screen from '../../../components/ui/Screen';
import ScreenIntro from '../../../components/ui/ScreenIntro';
import { SkeletonList } from '../../../components/ui/Skeleton';
import { useScreenFocused } from '../../../hooks/useScreenFocused';
import { useLanguage } from '../../../i18n';
import { answerClient, finishClientChat, readClientChat, staffChatError, staffChatKeys } from '../../../lib/assistant/staffChatApi';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ui } from '../opsKit/ui';

/** One conversation of «Сообщения» (docs/assistant/ASSISTANT.md §v7): read, answer, finish. */
export default function ManageMessageThreadScreen() {
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageMessageThread'>>();
    const { t } = useLanguage();
    const queryClient = useQueryClient();
    const key = staffChatKeys.thread(params.threadId);
    const focused = useScreenFocused();
    const query = useQuery({
        queryKey: key,
        queryFn: () => readClientChat(params.threadId),
        retry: false,
        refetchOnMount: 'always',
        refetchInterval: (state) => (focused && state.state.data?.status === 'open' ? staffChatPollMs('thread', staffChatLastAt(state.state.data)) : false),
    });
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const thread = query.data;

    const act = async (run: () => Promise<StaffChatThread>): Promise<boolean> => {
        if (busy) return false;
        setBusy(true);
        setError(null);
        try {
            await queryClient.cancelQueries({ queryKey: key });
            queryClient.setQueryData(key, await run());
            void queryClient.invalidateQueries({ queryKey: staffChatKeys.inbox(params.bizId) });
            return true;
        } catch (failure) {
            setError(staffChatError(failure) ?? t('clientChat.staff.failed'));
            return false;
        } finally {
            setBusy(false);
        }
    };
    const reply = async () => {
        const message = text.trim();
        if (message && await act(() => answerClient(params.threadId, message))) setText('');
    };

    if (!thread) {
        return (
            <Screen testID="message-thread-loading">
                {query.isLoading ? <SkeletonList rows={3} />
                    : <LoadError title={staffChatError(query.error) ?? t('clientChat.staff.failed')} onRetry={() => void query.refetch()} />}
            </Screen>
        );
    }
    const open = thread.status === 'open';
    return (
        <Screen
            keyboard
            testID="message-thread-screen"
            footer={open ? (
                <ActionBar primary={{ title: t('clientChat.send'), onPress: () => void reply(), disabled: busy || !text.trim(), testID: 'message-thread-send' }}>
                    <FormField
                        label={t('clientChat.staff.replyPlaceholder')}
                        value={text}
                        onChangeText={setText}
                        maxLength={STAFF_CHAT_LIMITS.maxMessageChars}
                        multiline
                        testID="message-thread-input"
                    />
                </ActionBar>
            ) : null}
        >
            <ScreenIntro>{thread.client_name || t('clientChat.staff.client')}</ScreenIntro>
            {thread.messages.some((message) => message.before_call) ? <Text style={ui.muted}>{t('clientChat.staff.botPart')}</Text> : null}
            <StaffChatMessages messages={thread.messages} side="staff" />
            {error ? <FeedbackBanner variant="danger" message={error} compact /> : null}
            {open ? (
                <Button title={t('clientChat.staff.finish')} onPress={() => void act(() => finishClientChat(params.threadId))} variant="outline" size="sm" disabled={busy} testID="message-thread-finish" />
            ) : (
                <Text style={ui.muted} testID="message-thread-ended">
                    {t(thread.closed_by === 'client' ? 'clientChat.staff.endedByClient' : thread.closed_by === 'auto' ? 'clientChat.staff.endedAuto' : 'clientChat.staff.endedByTeam')}
                </Text>
            )}
        </Screen>
    );
}
