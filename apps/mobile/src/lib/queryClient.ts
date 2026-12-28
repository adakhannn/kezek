import { onlineManager } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { AppQueryClient } from './appQueryClient';
import { getErrorMessage } from '../lib/errors';
import { logError } from './log';
import { shouldRetryQuery } from './retryPolicy';

/**
 * react-query learns the network state from expo-network (audit M5): without a connection what was read
 * already is not read again until it comes back (`refetchOnReconnect`); a first reading is tried (AppQueryClient).
 * Offline only on an explicit `false`, as useNetworkStatus decides (M4).
 */
export function connectOnlineManager(network: Pick<typeof Network, 'addNetworkStateListener'> & Partial<Pick<typeof Network, 'getNetworkStateAsync'>> = Network): void {
    if (typeof network.addNetworkStateListener !== 'function') return;
    onlineManager.setEventListener((setOnline) => {
        const apply = (state: Pick<Network.NetworkState, 'isConnected' | 'isInternetReachable'>) =>
            setOnline(state.isConnected !== false && state.isInternetReachable !== false);
        let changed = false;
        const subscription = network.addNetworkStateListener((state) => {
            changed = true;
            apply(state);
        });
        // The listener tells only changes. Opened without a connection, the app stayed «online», its queries
        // failed instead of waiting, and the connection coming back refetched nothing (B-039).
        void network.getNetworkStateAsync?.().then((state) => {
            if (!changed) apply(state);
        }).catch(() => undefined);
        return () => subscription.remove();
    });
}

connectOnlineManager();

/**
 * Настроенный QueryClient с улучшенной обработкой ошибок
 */
export const queryClient = new AppQueryClient({
    defaultOptions: {
        queries: {
            retry: shouldRetryQuery,
            retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),
            staleTime: 5 * 60 * 1000, // 5 минут
            refetchOnWindowFocus: true,
            refetchOnReconnect: true,
            refetchOnMount: true,
        },
        mutations: {
            // A press without a connection answers at once: paused, it would be sent later, when nobody expects it, and the
            // shift could not put the row into its own queue, which outlives the app (B-099).
            networkMode: 'always',
            retry: 0, // Мутации не повторяем автоматически
            onError: (error) => {
                // Логируем ошибки мутаций для отладки
                logError('QueryClient', 'Mutation error', { message: getErrorMessage(error) });
            },
        },
    },
});

