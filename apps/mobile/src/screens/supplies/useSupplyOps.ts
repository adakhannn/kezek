import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { SupplyItem, SupplySettableStatus } from '@shared-client/supplies';

import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../hooks/useAuth';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { useLanguage } from '../../i18n';
import { suppliesErrorText } from '../../lib/supplies';
import {
    enqueueSupplyOp,
    flushSupplyOps,
    getSupplyOps,
    loadSupplyOps,
    pendingOpsForBranch,
    queuedStatusByItem,
    subscribeSupplyOps,
    type SupplyOp,
    type SupplyOpActor,
} from '../../lib/suppliesOpQueue';
import { isBoardResponse, sendSupplyOp, suppliesKeys } from './api';

/** Dropped marks already shown in a toast: several mounted users of the queue share one replay. */
const reported = new Set<string>();

/** Put the server's item into every cached board that has it (after a mark was sent). */
export function replaceCachedSupplyItem(queryClient: QueryClient, item: SupplyItem) {
    queryClient.setQueriesData({ queryKey: suppliesKeys.all }, (data: unknown) => {
        if (!isBoardResponse(data) || !data.board.items.some((current) => current.id === item.id)) return data;
        return { ...data, board: { ...data.board, items: data.board.items.map((current) => (current.id === item.id ? item : current)) } };
    });
}

/**
 * The offline queue of status marks for a screen (supplies SPEC §3, ARCH_REVIEW B4): `mark` shows the new
 * status at once and queues it; the queue is replayed in order now, when the network returns and after a
 * Retry-After. Dropped marks get a toast and the board is read again. Mounted on the «Закупки» screens and
 * their entries (the Work and Business tabs), so a queue left behind is replayed while the app is open.
 */
export function useSupplyOps() {
    const { user } = useAuth();
    const userId = user?.id ?? null;
    const queryClient = useQueryClient();
    const { showToast } = useToast();
    const { t } = useLanguage();
    const { isOffline } = useNetworkStatus();
    const [ops, setOps] = useState<readonly SupplyOp[]>(() => getSupplyOps());
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const offlineRef = useRef(isOffline);
    offlineRef.current = isOffline;

    const flush = useCallback(async (): Promise<number> => {
        if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
        }
        const result = await flushSupplyOps(sendSupplyOp);
        for (const { item } of result.sent) replaceCachedSupplyItem(queryClient, item);
        const fresh = result.dropped.filter(({ op }) => !reported.has(op.opId));
        for (const { op, failure } of fresh) {
            reported.add(op.opId);
            showToast(t('supplies.queue.dropped', { name: op.itemName, reason: suppliesErrorText(failure, t) }), 'warning');
        }
        if (result.dropped.length) void queryClient.invalidateQueries({ queryKey: suppliesKeys.all });
        if (result.remaining > 0 && result.retryInMs !== null && !offlineRef.current) {
            timer.current = setTimeout(() => void flush(), Math.max(result.retryInMs, 1000));
        }
        return result.remaining;
    }, [queryClient, showToast, t]);

    useEffect(() => {
        const unsubscribe = subscribeSupplyOps(setOps);
        void loadSupplyOps(userId).then(() => {
            setOps(getSupplyOps());
            if (getSupplyOps().length && !offlineRef.current) void flush();
        });
        return () => {
            unsubscribe();
            if (timer.current) clearTimeout(timer.current);
        };
    }, [userId, flush]);

    // The network came back: replay what waited.
    useEffect(() => {
        if (!isOffline && getSupplyOps().length) void flush();
    }, [isOffline, flush]);

    const mark = useCallback((actor: SupplyOpActor, branchId: string, item: SupplyItem, status: SupplySettableStatus) => {
        enqueueSupplyOp({ actor, branchId, itemId: item.id, itemName: item.name, status });
        if (!offlineRef.current) void flush();
    }, [flush]);

    const queued = useMemo(() => queuedStatusByItem(ops), [ops]);
    const pendingFor = useCallback((branchId: string) => pendingOpsForBranch(ops, branchId), [ops]);

    return { ops, queued, pendingFor, mark, flush, isOffline };
}
