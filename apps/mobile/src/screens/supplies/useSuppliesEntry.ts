import { useQuery } from '@tanstack/react-query';

import { retrySuppliesRead, suppliesUnavailable } from '../../lib/supplies';
import { fetchSuppliesBoard, suppliesKeys, type SuppliesActor } from './api';
import { useSupplyOps } from './useSupplyOps';

/**
 * The «Закупки» entry of the Work tab (master) and the Business tab (manager): reads the board with the
 * server's default branch, the same query the screen opens with. The entry is hidden only when the server
 * does not have the feature (503 service_unavailable, an older server's 404; ARCH_REVIEW I7) and until the
 * first answer; any other failure keeps it, and the screen explains. Mounting it also replays marks left in
 * the offline queue.
 */
export function useSuppliesEntry(actor: SuppliesActor | null) {
    useSupplyOps();
    const board = useQuery({
        queryKey: actor ? suppliesKeys.board(actor, null) : ['supplies', 'none'],
        queryFn: () => fetchSuppliesBoard(actor as SuppliesActor, null),
        enabled: !!actor,
        retry: retrySuppliesRead,
        staleTime: 60_000,
    });
    const visible = !!actor && (!!board.data || (!!board.error && !suppliesUnavailable(board.error)));
    return { visible, data: board.data ?? null };
}
