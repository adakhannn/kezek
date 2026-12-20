import { renderHook } from '@testing-library/react-native';
import { useNetworkState } from 'expo-network';

import { networkStatusFrom, useNetworkStatus } from '../../hooks/useNetworkStatus';

jest.mock('expo-network', () => ({
    useNetworkState: jest.fn(),
}));

describe('useNetworkStatus', () => {
    const mockedUseNetworkState = useNetworkState as jest.Mock;

    afterEach(() => {
        mockedUseNetworkState.mockReset();
    });

    test('returns offline when disconnected', () => {
        mockedUseNetworkState.mockReturnValue({
            isConnected: false,
            isInternetReachable: false,
        });

        const { result } = renderHook(() => useNetworkStatus());

        expect(result.current.isConnected).toBe(false);
        expect(result.current.isInternetReachable).toBe(false);
        expect(result.current.isOffline).toBe(true);
    });

    test('returns offline when connected but internet is unreachable', () => {
        mockedUseNetworkState.mockReturnValue({
            isConnected: true,
            isInternetReachable: false,
        });

        const { result } = renderHook(() => useNetworkStatus());

        expect(result.current.isConnected).toBe(true);
        expect(result.current.isInternetReachable).toBe(false);
        expect(result.current.isOffline).toBe(true);
    });

    test('returns online only when connected and internet is reachable', () => {
        mockedUseNetworkState.mockReturnValue({
            isConnected: true,
            isInternetReachable: true,
        });

        const { result } = renderHook(() => useNetworkStatus());

        expect(result.current.isConnected).toBe(true);
        expect(result.current.isInternetReachable).toBe(true);
        expect(result.current.isOffline).toBe(false);
    });

    test('an unknown state is not offline and does not block booking (audit M4)', () => {
        for (const state of [undefined, {}, { isConnected: true, isInternetReachable: undefined }, { isConnected: null, isInternetReachable: null }]) {
            mockedUseNetworkState.mockReturnValue(state);
            const { result } = renderHook(() => useNetworkStatus());
            expect(result.current.isOffline).toBe(false);
        }
    });

    test('offline on an explicit false of either flag', () => {
        expect(networkStatusFrom({ isConnected: false }).isOffline).toBe(true);
        expect(networkStatusFrom({ isConnected: undefined, isInternetReachable: false }).isOffline).toBe(true);
    });
});
