import { useQuery } from '@tanstack/react-query';

import { fetchQueueAvailability, queueAvailabilityKey } from './clientQueueApi';

/** Where clients can queue now: one answer for the salon page and the time step. Nothing before it is known and after a failure. */
export function useQueueAvailability(bizId: string | null | undefined) {
    const { data, isError } = useQuery({
        queryKey: queueAvailabilityKey(bizId ?? ''),
        queryFn: () => fetchQueueAvailability(bizId!),
        enabled: !!bizId,
        retry: false,
        staleTime: 30_000,
    });
    return isError ? null : data ?? null;
}
