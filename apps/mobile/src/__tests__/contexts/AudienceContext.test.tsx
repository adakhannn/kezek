/**
 * «Для кого» (docs/AUDIENCE_SPLIT.md): the client's side on the device (SecureStore kezek_audience) and
 * in the profile. A profile with a choice wins on sign-in; an empty profile gets the device's choice.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { AudienceEmptyState, AudienceSalonHint, AudienceSwitch } from '../../components/AudienceControls';
import { AudienceProvider, useAudience } from '../../contexts/AudienceContext';
import { readStoredAudience, syncAudienceWithProfile } from '../../lib/audienceStorage';
import { apiRequest } from '../../lib/api';
import { supabase } from '../../lib/supabase';

jest.mock('../../lib/api', () => ({ apiRequest: jest.fn() }));
jest.setTimeout(30000);

const mockedApiRequest = apiRequest as jest.Mock;
const mockedSupabase = supabase as unknown as {
    from: jest.Mock;
    auth: { getSession: jest.Mock; onAuthStateChange: jest.Mock };
};
const getItem = SecureStore.getItemAsync as jest.Mock;
const setItem = SecureStore.setItemAsync as jest.Mock;

function profileRow(audience: string | null, error: unknown = null) {
    const query: { select: jest.Mock; eq: jest.Mock; maybeSingle: jest.Mock } = {
        select: jest.fn((): unknown => query),
        eq: jest.fn((): unknown => query),
        maybeSingle: jest.fn().mockResolvedValue({ data: error ? null : { audience }, error }),
    };
    mockedSupabase.from.mockImplementation(() => query);
    return query;
}

function signedIn(value: boolean) {
    mockedSupabase.auth.getSession.mockResolvedValue({
        data: { session: value ? { access_token: 'token', user: { id: 'user-1' } } : null },
        error: null,
    });
}

/** The POST /api/profile/audience bodies, in order. */
function profileWrites(): unknown[] {
    return mockedApiRequest.mock.calls
        .filter(([path]) => path === '/profile/audience')
        .map(([, init]) => JSON.parse(init.body).audience);
}

function captureAuth() {
    let onAuth: (event: string, session: unknown) => void = () => {};
    mockedSupabase.auth.onAuthStateChange.mockImplementation((callback) => {
        onAuth = callback;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
    });
    return async (event: 'SIGNED_IN' | 'INITIAL_SESSION' | 'SIGNED_OUT') => {
        const inside = event !== 'SIGNED_OUT';
        signedIn(inside);
        await act(async () => {
            onAuth(event, inside ? { access_token: 'token', user: { id: 'user-1' } } : null);
            await jest.runAllTimersAsync();
        });
    };
}

async function settle() {
    await act(async () => {
        await jest.runAllTimersAsync();
    });
}

function Probe() {
    const { audience, choose } = useAudience();
    return (
        <>
            <Text testID="audience">{audience ?? 'none'}</Text>
            <Text testID="everyone" onPress={() => choose(null)}>Всем</Text>
        </>
    );
}

function renderProvider(children: React.ReactNode = null) {
    return render(
        <AudienceProvider>
            <Probe />
            {children}
        </AudienceProvider>,
    );
}

describe('audience storage and profile sync', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
        getItem.mockResolvedValue(null);
        setItem.mockResolvedValue(undefined);
        mockedApiRequest.mockResolvedValue({ ok: true, data: { audience: 'women' } });
        mockedSupabase.auth.onAuthStateChange.mockImplementation(() => ({ data: { subscription: { unsubscribe: jest.fn() } } }));
        signedIn(false);
        profileRow(null);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('a side or «Всем» is read back from SecureStore kezek_audience, nothing else', async () => {
        getItem.mockResolvedValueOnce('men');
        await expect(readStoredAudience()).resolves.toBe('men');
        expect(getItem).toHaveBeenCalledWith('kezek_audience');
        getItem.mockResolvedValueOnce('all');
        await expect(readStoredAudience()).resolves.toBe('all');
        getItem.mockResolvedValueOnce('kids');
        await expect(readStoredAudience()).resolves.toBeNull();
        getItem.mockRejectedValueOnce(new Error('locked'));
        await expect(readStoredAudience()).resolves.toBeNull();
    });

    test('sync: the profile wins; an empty profile gets the device choice; an unread profile is left alone', async () => {
        signedIn(true);
        profileRow('men');
        await expect(syncAudienceWithProfile('user-1', 'women')).resolves.toBe('men');
        profileRow('all');
        await expect(syncAudienceWithProfile('user-1', 'women')).resolves.toBe('all');
        expect(profileWrites()).toEqual([]);

        profileRow(null);
        await expect(syncAudienceWithProfile('user-1', 'women')).resolves.toBeNull();
        await expect(syncAudienceWithProfile('user-1', 'all')).resolves.toBeNull();
        expect(profileWrites()).toEqual(['women', 'all']);

        mockedApiRequest.mockClear();
        profileRow(null);
        await expect(syncAudienceWithProfile('user-1', null)).resolves.toBeNull();
        profileRow(null, { message: 'denied' });
        await expect(syncAudienceWithProfile('user-1', 'women')).resolves.toBeNull();
        expect(profileWrites()).toEqual([]);
    });

    test('the stored side is applied at start; a choice is stored and, signed out, not sent', async () => {
        getItem.mockResolvedValue('women');
        renderProvider(<AudienceSwitch />);
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('women');

        fireEvent.press(screen.getByTestId('audience-switch-men'));
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('men');
        expect(setItem).toHaveBeenCalledWith('kezek_audience', 'men');
        expect(profileWrites()).toEqual([]);
    });

    test('until a side is chosen there is none; a chosen one is stored and, signed in, saved', async () => {
        signedIn(true);
        renderProvider(<AudienceSwitch />);
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('none');

        fireEvent.press(screen.getByTestId('audience-switch-women'));
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('women');
        expect(setItem).toHaveBeenCalledWith('kezek_audience', 'women');
        expect(profileWrites()).toEqual(['women']);
    });

    test('«Всем» is a choice: it is stored, saved when signed in, and shows everything', async () => {
        signedIn(true);
        getItem.mockResolvedValue('women');
        const first = renderProvider();
        await settle();
        fireEvent.press(screen.getByTestId('everyone'));
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('none');
        expect(setItem).toHaveBeenCalledWith('kezek_audience', 'all');
        expect(profileWrites()).toEqual(['all']);

        // The same choice once more changes nothing.
        fireEvent.press(screen.getByTestId('everyone'));
        await settle();
        expect(profileWrites()).toEqual(['all']);
        first.unmount();

        // The next start reads «all» back: no side.
        getItem.mockResolvedValue('all');
        renderProvider();
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('none');
    });

    test('a failed profile save says so; the side still applies on the device', async () => {
        signedIn(true);
        mockedApiRequest.mockRejectedValue(new Error('offline'));
        renderProvider(<AudienceSwitch />);
        await settle();
        fireEvent.press(screen.getByTestId('audience-switch-men'));
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('men');
        expect(screen.getByTestId('audience-save-error')).toBeTruthy();
    });

    test('sign-in: a profile with a choice replaces the device side', async () => {
        const auth = captureAuth();
        getItem.mockResolvedValue('women');
        profileRow('men');
        renderProvider();
        await settle();
        await auth('SIGNED_IN');
        expect(screen.getByTestId('audience').props.children).toBe('men');
        expect(setItem).toHaveBeenCalledWith('kezek_audience', 'men');
        expect(profileWrites()).toEqual([]);
    });

    // B-098: chosen on another device, «Всем» was taken for no choice and overwritten by the side of this one.
    test('sign-in: «Всем» of the profile replaces the device side', async () => {
        const auth = captureAuth();
        getItem.mockResolvedValue('women');
        profileRow('all');
        renderProvider();
        await settle();
        await auth('SIGNED_IN');
        expect(screen.getByTestId('audience').props.children).toBe('none');
        expect(setItem).toHaveBeenCalledWith('kezek_audience', 'all');
        expect(profileWrites()).toEqual([]);
    });

    test('sign-in: an empty profile gets the device side, once per user and run', async () => {
        const auth = captureAuth();
        getItem.mockResolvedValue('women');
        profileRow(null);
        renderProvider();
        await settle();
        await auth('INITIAL_SESSION');
        await auth('SIGNED_IN');
        expect(screen.getByTestId('audience').props.children).toBe('women');
        expect(profileWrites()).toEqual(['women']);
    });

    test('the empty catalog and the salon hint switch the side', async () => {
        getItem.mockResolvedValue('women');
        renderProvider(
            <>
                <AudienceEmptyState audience="women" />
                <AudienceSalonHint side="women" />
            </>,
        );
        await settle();
        expect(screen.getByText('Для женщин здесь пока ничего нет')).toBeTruthy();
        expect(screen.getByText('Здесь услуги только для женщин')).toBeTruthy();
        fireEvent.press(screen.getByText('Показать услуги для мужчин'));
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('men');
        fireEvent.press(screen.getByText('Показать услуги для женщин'));
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('women');
    });
});
