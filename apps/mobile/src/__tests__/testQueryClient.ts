import { AppQueryClient } from '../lib/appQueryClient';

/** The app's client: a first reading is tried without a connection too, and so is an action. */
export function createTestQueryClient() {
    return new AppQueryClient({
        defaultOptions: {
            queries: {
                retry: false,
                gcTime: Infinity,
            },
            mutations: {
                networkMode: 'always',
                gcTime: Infinity,
            },
        },
    });
}
