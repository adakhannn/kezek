import { STAFF_CHAT_LIMITS, staffChatLastAt, staffChatPollMs, type StaffChatThread } from '@shared-client/clientChat';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { useScreenFocused } from '../../../hooks/useScreenFocused';
import { callStaff, leaveStaffChat, readOwnStaffChat, staffChatError, staffChatKeys, writeToStaff } from '../../../lib/assistant/staffChatApi';

/**
 * The client's conversation with the people of the business (docs/assistant/ASSISTANT.md §v7), the website's useStaffChat: read
 * when the chat opens and every few seconds while it is open. A failed poll is silent, a failed action says why.
 */
export function useStaffChat({ slug, userId, active, failedText }: { slug: string; userId: string | null; active: boolean; failedText: string }) {
    const queryClient = useQueryClient();
    const key = staffChatKeys.own(slug, userId);
    const focused = useScreenFocused();
    const query = useQuery({
        queryKey: key,
        queryFn: async (): Promise<StaffChatThread | null> => {
            const next = await readOwnStaffChat(slug);
            const shown = queryClient.getQueryData<StaffChatThread | null>(key);
            // A conversation that ended and was read is history: the bot answers again.
            return next && (next.status === 'open' || next.unread || shown?.id === next.id) ? next : null;
        },
        enabled: active,
        retry: false,
        staleTime: 0,
        // Only while this screen is the visible one (audit M3).
        refetchInterval: (state) => (focused && state.state.data?.status === 'open' ? staffChatPollMs('thread', staffChatLastAt(state.state.data)) : false),
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const thread = active ? query.data ?? null : null;

    const act = async (run: () => Promise<StaffChatThread | null>): Promise<boolean> => {
        setBusy(true);
        setError(null);
        try {
            // A poll on its way would put the older conversation back.
            await queryClient.cancelQueries({ queryKey: key });
            queryClient.setQueryData(key, await run());
            return true;
        } catch (failure) {
            setError(staffChatError(failure) ?? failedText);
            return false;
        } finally {
            setBusy(false);
        }
    };

    return {
        thread, busy, error,
        call: (text: string, history: { role: 'user' | 'assistant'; content: string }[]) =>
            act(() => callStaff(slug, text, history.slice(-STAFF_CHAT_LIMITS.maxHistoryMessages))),
        send: (text: string) => act(() => writeToStaff(slug, text)),
        /** Back to the bot: an open conversation is closed first. */
        leave: () => act(async () => {
            if (thread?.status === 'open') await leaveStaffChat(slug);
            return null;
        }),
    };
}
