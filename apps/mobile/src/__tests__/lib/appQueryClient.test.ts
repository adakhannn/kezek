import { InfiniteQueryObserver, MutationObserver, onlineManager, QueryObserver } from '@tanstack/react-query';

import { AppQueryClient } from '../../lib/appQueryClient';
import { queryClient } from '../../lib/queryClient';
import { shouldRetryQuery } from '../../lib/retryPolicy';

const noConnection = () => new TypeError('Network request failed');
const settle = () => new Promise((resolve) => setImmediate(resolve));

function client() {
    const made = new AppQueryClient({ defaultOptions: { queries: { retry: shouldRetryQuery, gcTime: Infinity, refetchOnReconnect: true, staleTime: 300_000 } } });
    made.mount();
    return made;
}

afterEach(() => onlineManager.setOnline(true));

describe('without a connection (B-099)', () => {
    test('a first reading is tried and fails at once; the connection coming back reads it again', async () => {
        const made = client();
        onlineManager.setOnline(false);
        const read = jest.fn<Promise<string>, []>().mockRejectedValue(noConnection());
        const observer = new QueryObserver(made, { queryKey: ['salons'], queryFn: read });
        const stop = observer.subscribe(() => undefined);
        await settle();
        expect(read).toHaveBeenCalledTimes(1);
        expect(observer.getCurrentResult()).toMatchObject({ isLoading: false, isError: true, data: undefined });

        read.mockResolvedValue('salons');
        onlineManager.setOnline(true);
        await settle();
        expect(observer.getCurrentResult()).toMatchObject({ isSuccess: true, data: 'salons' });
        stop();
        made.unmount();
    });

    test('so is the first page of a list; the copy kept on the phone is its answer', async () => {
        const made = client();
        onlineManager.setOnline(false);
        const observer = new InfiniteQueryObserver(made, {
            queryKey: ['visits'], queryFn: async () => 'the copy', initialPageParam: 0, getNextPageParam: () => undefined,
        });
        const stop = observer.subscribe(() => undefined);
        await settle();
        expect(observer.getCurrentResult().data?.pages).toEqual(['the copy']);
        stop();
        made.unmount();
    });

    test('what was read already stays on the screen without an error and waits for the connection', async () => {
        const made = client();
        made.setQueryData(['salons'], 'old', { updatedAt: 1 });
        onlineManager.setOnline(false);
        const read = jest.fn(async () => 'new');
        const observer = new QueryObserver(made, { queryKey: ['salons'], queryFn: read });
        const stop = observer.subscribe(() => undefined);
        await settle();
        expect(read).not.toHaveBeenCalled();
        expect(observer.getCurrentResult()).toMatchObject({ data: 'old', isError: false, isPaused: true });

        onlineManager.setOnline(true);
        await settle();
        expect(observer.getCurrentResult()).toMatchObject({ data: 'new', isError: false });
        stop();
        made.unmount();
    });

    test('a reading that names its own rule keeps it', () => {
        expect(client().defaultQueryOptions({ queryKey: ['own'], networkMode: 'offlineFirst' }).networkMode).toBe('offlineFirst');
    });

    test('an action answers at once instead of being sent later', async () => {
        onlineManager.setOnline(false);
        const send = jest.fn().mockRejectedValue(noConnection());
        const action = new MutationObserver(queryClient, { mutationFn: send, onError: () => undefined });
        await expect(action.mutate(undefined)).rejects.toThrow('Network request failed');
        expect(send).toHaveBeenCalledTimes(1);
    });
});
