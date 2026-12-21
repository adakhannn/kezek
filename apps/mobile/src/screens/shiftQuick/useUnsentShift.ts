import { useQuery } from '@tanstack/react-query';

import { useAuth } from '../../hooks/useAuth';
import { listQueuedOperations, ownsOperation } from './offlineStorage';

/**
 * Whether this phone still holds shift rows of the card that never reached the server. They are kept while the owner has
 * «Финансы» off, and the master reads why they were not sent (docs/BUSINESS_SECTIONS.md).
 */
export function useUnsentShift(staffId: string | undefined, enabled: boolean): boolean {
    const { user } = useAuth();
    const userId = user?.id;
    const { data } = useQuery({
        queryKey: ['shift-unsent', userId, staffId],
        queryFn: async () => (await listQueuedOperations(userId as string)).some((operation) => ownsOperation(operation, { userId: userId as string, staffId: staffId as string })),
        enabled: enabled && !!userId && !!staffId,
        // The phone's own storage: read without a connection too.
        networkMode: 'always',
        retry: false,
    });
    return data === true;
}
