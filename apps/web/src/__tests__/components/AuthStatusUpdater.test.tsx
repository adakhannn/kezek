/** @jest-environment jsdom */

import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { act, render } from '@testing-library/react';

import { AuthStatusUpdater } from '@/app/_components/AuthStatusWrapper';

const refresh = jest.fn();
const network = jest.fn(async () => ({ ok: true }));
const originalFetch = global.fetch;
const unsubscribe = jest.fn();
let authCallback: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;

jest.mock('next/navigation', () => ({
    useRouter: () => ({ refresh }),
}));

jest.mock('@/lib/supabaseClient', () => ({
    supabase: {
        auth: {
            onAuthStateChange: (callback: (event: AuthChangeEvent, session: Session | null) => void) => {
                authCallback = callback;
                return { data: { subscription: { unsubscribe } } };
            },
        },
    },
}));

function session(userId: string): Session {
    return { user: { id: userId } } as Session;
}

/** The listener starts once the Supabase client has loaded. */
async function open() {
    const view = render(<AuthStatusUpdater />);
    for (let i = 0; i < 5 && !authCallback; i += 1) await act(async () => {});
    expect(authCallback).toBeDefined();
    return view;
}

describe('AuthStatusUpdater', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        refresh.mockReset();
        network.mockClear();
        global.fetch = network as unknown as typeof fetch;
        unsubscribe.mockReset();
        authCallback = undefined;
        document.cookie = 'sb-ref-auth-token.0=x';
    });

    afterEach(() => {
        jest.useRealTimers();
        global.fetch = originalFetch;
        document.cookie = 'sb-ref-auth-token.0=; max-age=0';
    });

    it('does not refresh for the initial session, duplicate sign-in, or token refresh', async () => {
        await open();

        act(() => {
            authCallback?.('INITIAL_SESSION', session('user-1'));
            authCallback?.('SIGNED_IN', session('user-1'));
            authCallback?.('TOKEN_REFRESHED', session('user-1'));
            jest.runAllTimers();
        });

        expect(refresh).not.toHaveBeenCalled();
    });

    it('refreshes once for a real identity change and once for sign-out', async () => {
        await open();

        act(() => {
            authCallback?.('INITIAL_SESSION', session('user-1'));
            authCallback?.('SIGNED_IN', session('user-2'));
            jest.runAllTimers();
        });
        expect(refresh).toHaveBeenCalledTimes(1);

        act(() => {
            authCallback?.('SIGNED_OUT', null);
            jest.runAllTimers();
        });
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    // An iPhone forgets in a week the cookie of a session that the page has written itself (B-118).
    it('asks the server to write a session that this page has opened or renewed, and only then', async () => {
        const asked = () => network.mock.calls.filter((call) => JSON.stringify(call) === JSON.stringify(['/api/auth/renew', { method: 'POST' }])).length;
        await open();
        act(() => {
            authCallback?.('INITIAL_SESSION', session('user-1'));
            // supabase-js says so each time the tab is looked at again.
            authCallback?.('SIGNED_IN', session('user-1'));
        });
        expect(asked()).toBe(0);
        act(() => { authCallback?.('TOKEN_REFRESHED', session('user-1')); });
        expect(asked()).toBe(1);
        act(() => { authCallback?.('SIGNED_IN', session('user-2')); });
        expect(asked()).toBe(2);
        act(() => { authCallback?.('SIGNED_OUT', null); });
        expect(asked()).toBe(2);
    });

    it('cancels pending work and unsubscribes on unmount', async () => {
        const view = await open();
        act(() => {
            authCallback?.('INITIAL_SESSION', session('user-1'));
            authCallback?.('USER_UPDATED', session('user-1'));
        });

        view.unmount();
        act(() => jest.runAllTimers());

        expect(refresh).not.toHaveBeenCalled();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('a sign-in that finished before the listener started refreshes a page opened signed out', async () => {
        document.cookie = 'sb-ref-auth-token.0=; max-age=0';
        await open();
        act(() => {
            authCallback?.('INITIAL_SESSION', session('user-1'));
            jest.runAllTimers();
        });
        expect(refresh).toHaveBeenCalledTimes(1);
        expect(network).toHaveBeenCalledWith('/api/auth/renew', { method: 'POST' });
    });

    it('a page left before the client loaded never subscribes', async () => {
        render(<AuthStatusUpdater />).unmount();
        for (let i = 0; i < 5; i += 1) await act(async () => {});
        expect(authCallback).toBeUndefined();
    });
});
