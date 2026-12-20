import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { staffChatListLastAt, staffChatPollMs } from '@shared-client/clientChat';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Text } from 'react-native';

import { staffChatTime } from '../../../components/assistant/StaffChatMessages';
import { StatusPill } from '../../../components/ui/Badge';
import EmptyState from '../../../components/ui/EmptyState';
import ListRow, { ListGroup } from '../../../components/ui/ListRow';
import Screen from '../../../components/ui/Screen';
import { SkeletonList } from '../../../components/ui/Skeleton';
import { useScreenFocused } from '../../../hooks/useScreenFocused';
import { useLanguage } from '../../../i18n';
import { readClientChats, staffChatKeys } from '../../../lib/assistant/staffChatApi';
import type { RootStackParamList } from '../../../navigation/types';
import { LoadError, ui } from '../opsKit/ui';

/**
 * «Сообщения» (the website's /dashboard/messages, docs/assistant/ASSISTANT.md §v7): the conversations clients handed over from
 * the booking chat. The owner, the admins and the administrators; the server answers 403 to anyone else.
 */
export default function ManageMessagesScreen() {
    const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'ManageMessages'>>();
    const { t, locale } = useLanguage();
    const [refreshing, setRefreshing] = useState(false);
    const focused = useScreenFocused();
    const query = useQuery({
        queryKey: staffChatKeys.inbox(params.bizId),
        queryFn: () => readClientChats(params.bizId),
        retry: false,
        refetchOnMount: 'always',
        // The list under an open conversation does not ask (audit M3).
        refetchInterval: (state) => (focused ? staffChatPollMs('list', staffChatListLastAt(state.state.data?.threads)) : false),
    });
    const inbox = query.data;
    const onRefresh = async () => {
        setRefreshing(true);
        try { await query.refetch(); } finally { setRefreshing(false); }
    };

    let body;
    if (query.isLoading) body = <SkeletonList rows={4} testID="messages-loading" />;
    else if (!inbox) body = <LoadError title={t('clientChat.staff.failed')} onRetry={() => void query.refetch()} />;
    else if (inbox.threads.length === 0) {
        body = <EmptyState icon="mail-open-outline" title={t('clientChat.staff.emptyTitle')} message={t('clientChat.staff.emptyText')} />;
    } else {
        body = (
            <ListGroup testID="messages-list">
                {inbox.threads.map((item, index) => (
                    <ListRow
                        key={item.id}
                        title={item.client_name || t('clientChat.staff.client')}
                        subtitle={[item.preview, staffChatTime(item.last_at, locale)].filter(Boolean).join('\n')}
                        subtitleNumberOfLines={3}
                        trailing={item.waiting
                            ? <StatusPill label={t('clientChat.staff.statusWaiting')} tone="warning" />
                            : <StatusPill label={t(item.status === 'closed' ? 'clientChat.staff.statusClosed' : 'clientChat.staff.statusAnswered')} tone="neutral" />}
                        onPress={() => navigation.navigate('ManageMessageThread', { bizId: params.bizId, threadId: item.id })}
                        testID={`messages-row-${index}`}
                    />
                ))}
            </ListGroup>
        );
    }
    return (
        <Screen refreshing={refreshing} onRefresh={() => void onRefresh()} testID="manage-messages-screen">
            <Text style={ui.muted}>{t(inbox && !inbox.enabled ? 'clientChat.staff.off' : 'clientChat.staff.subtitle')}</Text>
            {body}
        </Screen>
    );
}
