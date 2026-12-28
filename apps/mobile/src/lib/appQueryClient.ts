import {
    QueryClient,
    type DefaultedQueryObserverOptions,
    type DefaultError,
    type QueryKey,
    type QueryObserverOptions,
} from '@tanstack/react-query';

/**
 * The first reading of anything is always tried; a later one waits for the connection and leaves what is on
 * the screen. react-query would pause the first one too, and a paused first reading has neither data nor an
 * error: opened without a connection, the app told an owner that they own no business and a client that they
 * have no bookings, and never got to the copies kept on the phone (B-099). Tried, it fails at once, the screen
 * says so or shows the copy, and the connection coming back reads it again.
 */
export class AppQueryClient extends QueryClient {
    override defaultQueryOptions<
        TQueryFnData = unknown,
        TError = DefaultError,
        TData = TQueryFnData,
        TQueryData = TQueryFnData,
        TQueryKey extends QueryKey = QueryKey,
        TPageParam = never,
    >(
        options:
            | QueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey, TPageParam>
            | DefaultedQueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey>,
    ): DefaultedQueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey> {
        const defaulted = super.defaultQueryOptions(options);
        if (defaulted.networkMode) return defaulted;
        const read = this.getQueryCache().get(defaulted.queryHash)?.state.data !== undefined;
        return { ...defaulted, networkMode: read ? 'online' : 'always' };
    }
}
