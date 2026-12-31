import { useQuery } from '@tanstack/react-query';

import { useLanguage } from '../../../i18n';
import { useNavigationSession } from '../../../navigation/NavigationSessionContext';
import { type ClientChatStatus, clientChatKeys, fetchClientChatStatus } from './clientChatApi';

/**
 * Whether the salon answers in the booking chat, and who is writing. The salon screen asks at once, beside its own data, so that the block is usually
 * known when the page is drawn (B-128); the block itself then finds the same answer.
 */
export function useClientChatStatus(slug: string) {
    const { locale } = useLanguage();
    const { session } = useNavigationSession();
    const userId = session?.user?.id ?? null;
    return useQuery({
        queryKey: clientChatKeys.status(slug, userId, locale),
        queryFn: async ({ client, queryKey }) => {
            const status = await fetchClientChatStatus(slug);
            // A signed-in person whom the answer does not name was not recognised just now: what was known of them stays (B-131).
            const known = userId && !status.viewer ? client.getQueryData<ClientChatStatus>(queryKey) : undefined;
            return known ? { ...status, viewer: known.viewer, staffChat: known.staffChat } : status;
        },
        enabled: !!slug,
        retry: false,
        staleTime: 60_000,
    });
}
