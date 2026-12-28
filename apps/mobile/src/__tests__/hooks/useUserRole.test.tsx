import React from 'react';
import { onlineManager, QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';

import { useUserRole } from '../../hooks/useUserRole';
import { apiRequest } from '../../lib/api';
import { lastKnownRolesKey } from '../../lib/lastKnownRoles';
import { supabase } from '../../lib/supabase';
import { createTestQueryClient } from '../testQueryClient';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));

const api = apiRequest as jest.Mock;
const auth = supabase.auth as unknown as { getUser: jest.Mock; getSession: jest.Mock };
const store = new Map<string, string>();

const roles = (over: object = {}) => ({ ok: true, data: { isBusinessManager: false, isStaff: false, isSuperAdmin: false, ...over } });

/** Who is signed in: the shared ['user'] read and the session the request's token comes from. */
function signedInAs(id: string) {
    auth.getUser.mockResolvedValue({ data: { user: { id } }, error: null });
    auth.getSession.mockResolvedValue({ data: { session: { user: { id }, access_token: 'test' } }, error: null });
}

function mountHook(client: QueryClient = createTestQueryClient()) {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return { client, ...renderHook(() => useUserRole(), { wrapper }) };
}

beforeEach(() => {
    store.clear();
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => store.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { store.set(key, value); });
    api.mockReset();
    signedInAs('user-1');
});

afterEach(() => onlineManager.setOnline(true));

describe('useUserRole (audit M8)', () => {
    test('one request names every role; the phone queries no tables', async () => {
        api.mockResolvedValue(roles({ isBusinessManager: true, isStaff: true, isSuperAdmin: true }));
        const { result } = mountHook();

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current).toMatchObject({ isBusinessManager: true, isStaff: true, isSuperAdmin: true, loadError: null });
        expect(api.mock.calls).toEqual([['/me/roles']]);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    test('a client has no roles and no error', async () => {
        api.mockResolvedValue(roles());
        const { result } = mountHook();

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current).toMatchObject({ isBusinessManager: false, isStaff: false, loadError: null });
    });

    test('a failed refetch keeps the roles already known', async () => {
        api.mockResolvedValueOnce(roles({ isBusinessManager: true }));
        const { result } = mountHook();
        await waitFor(() => expect(result.current.isBusinessManager).toBe(true));

        api.mockRejectedValue(new Error('HTTP 503'));
        await act(async () => { await result.current.refetch(); });

        expect(result.current).toMatchObject({ isBusinessManager: true, loadError: null, isLoading: false });
    });

    test('a failed read after a restart keeps the last roles of this account', async () => {
        store.set(lastKnownRolesKey('user-1'), JSON.stringify({ isBusinessManager: true, isStaff: false, isSuperAdmin: false }));
        api.mockRejectedValue(new Error('HTTP 503'));
        const { result } = mountHook();

        await waitFor(() => expect(api).toHaveBeenCalled());
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current).toMatchObject({ isBusinessManager: true, loadError: null });
    });

    test('another account never gets them: a failed read is an error, and a retry clears it', async () => {
        store.set(lastKnownRolesKey('user-1'), JSON.stringify({ isBusinessManager: true, isStaff: true, isSuperAdmin: false }));
        signedInAs('user-2');
        api.mockRejectedValueOnce(new Error('HTTP 503'));
        const { result } = mountHook();

        await waitFor(() => expect(result.current.loadError).toBeTruthy());
        expect(result.current).toMatchObject({ isBusinessManager: false, isStaff: false, isLoading: false });

        api.mockResolvedValue(roles({ isStaff: true }));
        await act(async () => { await result.current.refetch(); });
        await waitFor(() => expect(result.current).toMatchObject({ isStaff: true, isBusinessManager: false, loadError: null }));
    });

    test('an answer that came under another session is dropped and not saved', async () => {
        auth.getSession.mockResolvedValue({ data: { session: { user: { id: 'user-2' } } }, error: null });
        api.mockResolvedValue(roles({ isBusinessManager: true }));
        const { result } = mountHook();

        await waitFor(() => expect(result.current.loadError).toBeTruthy());
        expect(result.current.isBusinessManager).toBe(false);
        expect(store.size).toBe(0);
    });

    test('an answer that is not ours (a captive portal) is a failed read, not "no roles"', async () => {
        api.mockResolvedValue({});
        const { result } = mountHook();

        await waitFor(() => expect(result.current.loadError).toBeTruthy());
    });

    test('the server taking a role away does remove it, also from the saved roles', async () => {
        store.set(lastKnownRolesKey('user-1'), JSON.stringify({ isBusinessManager: true, isStaff: true, isSuperAdmin: false }));
        api.mockResolvedValue(roles({ isStaff: true }));
        const { result } = mountHook();

        await waitFor(() => expect(result.current).toMatchObject({ isBusinessManager: false, isStaff: true, isLoading: false }));
        expect(JSON.parse(store.get(lastKnownRolesKey('user-1'))!)).toMatchObject({ isBusinessManager: false, isStaff: true });
    });

    test('without a connection the saved roles are used; with none it is an error, not a wait', async () => {
        const client = createTestQueryClient();
        client.setQueryData(['user'], { id: 'user-1' });
        onlineManager.setOnline(false);
        api.mockRejectedValue(new TypeError('Network request failed'));
        const { result, unmount } = mountHook(client);
        await waitFor(() => expect(result.current.loadError).toBeTruthy());
        expect(result.current.isLoading).toBe(false);
        unmount();

        store.set(lastKnownRolesKey('user-1'), JSON.stringify({ isBusinessManager: false, isStaff: true, isSuperAdmin: false }));
        const next = createTestQueryClient();
        next.setQueryData(['user'], { id: 'user-1' });
        const second = mountHook(next);
        await waitFor(() => expect(second.result.current).toMatchObject({ isStaff: true, loadError: null, isLoading: false }));
    });
});
