import { STAFF_CHAT_POLL_MS } from '@shared-client/clientChat';
import { useQuery } from '@tanstack/react-query';

import { readClientChats, staffChatKeys } from '../../../lib/assistant/staffChatApi';

/**
 * The «Сообщения» tile of the Business tab (docs/assistant/ASSISTANT.md §v7): while clients may call a person, or somebody still
 * waits for an answer. Hidden while loading and on any failure (an older server): an extra entry, never a broken one.
 */
export function useMessagesEntry(bizId: string | null) {
    const inbox = useQuery({
        queryKey: staffChatKeys.inbox(bizId ?? 'none'),
        queryFn: () => readClientChats(bizId as string),
        enabled: !!bizId,
        retry: false,
        staleTime: STAFF_CHAT_POLL_MS.list,
    });
    return { visible: !!bizId && (inbox.data?.enabled === true || (inbox.data?.waiting ?? 0) > 0) };
}
