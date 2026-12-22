import { onlineManager } from '@tanstack/react-query';

import { connectOnlineManager } from '../../lib/queryClient';

type State = { isConnected?: boolean; isInternetReachable?: boolean };

function fakeNetwork(initial: State) {
    let listener: ((state: State) => void) | undefined;
    return {
        network: {
            addNetworkStateListener: jest.fn((next: (state: State) => void) => {
                listener = next;
                return { remove: jest.fn() };
            }),
            getNetworkStateAsync: jest.fn(async () => initial),
        },
        change: (state: State) => listener?.(state),
    };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

// The manager subscribes to the network only while something listens to it, as a mounted QueryClient does.
let stop: () => void;
beforeEach(() => { stop = onlineManager.subscribe(() => undefined); });
afterEach(() => {
    stop();
    onlineManager.setOnline(true);
});

test('opened without a connection the app is offline at once and hears the connection come back (B-039)', async () => {
    const { network, change } = fakeNetwork({ isConnected: false });
    connectOnlineManager(network as never);
    await settle();
    expect(onlineManager.isOnline()).toBe(false);

    const heard = jest.fn();
    const unsubscribe = onlineManager.subscribe(heard);
    change({ isConnected: true, isInternetReachable: true });
    expect(heard).toHaveBeenCalledWith(true);
    unsubscribe();
});

test('a change that came before the first answer wins', async () => {
    const { network, change } = fakeNetwork({ isConnected: false });
    connectOnlineManager(network as never);
    change({ isConnected: true });
    await settle();
    expect(onlineManager.isOnline()).toBe(true);
});

test('an unknown first state is online', async () => {
    const { network } = fakeNetwork({});
    connectOnlineManager(network as never);
    await settle();
    expect(onlineManager.isOnline()).toBe(true);
});
