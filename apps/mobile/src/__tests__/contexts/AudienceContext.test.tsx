/**
 * «Для кого» (docs/AUDIENCE_SPLIT.md): the client's side on the device (SecureStore kezek_audience) and
 * in the profile. A profile with a choice wins on sign-in; an empty profile gets the device's choice.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { AudienceCatalogBar, AudienceEmptyState, AudienceSalonHint } from '../../components/AudienceControls';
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
    const { audience } = useAudience();
    return <Text testID="audience">{audience ?? 'none'}</Text>;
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

    test('only women or men are read back from SecureStore kezek_audience', async () => {
        getItem.mockResolvedValueOnce('men');
        await expect(readStoredAudience()).resolves.toBe('men');
        expect(getItem).toHaveBeenCalledWith('kezek_audience');
        getItem.mockResolvedValueOnce('all');
        await expect(readStoredAudience()).resolves.toBeNull();
        getItem.mockRejectedValueOnce(new Error('locked'));
        await expect(readStoredAudience()).resolves.toBeNull();
    });

    test('sync: the profile wins; an empty profile gets the device choice; an unread profile is left alone', async () => {
        signedIn(true);
        profileRow('men');
        await expect(syncAudienceWithProfile('user-1', 'women')).resolves.toBe('men');
        expect(profileWrites()).toEqual([]);

        profileRow(null);
        await expect(syncAudienceWithProfile('user-1', 'women')).resolves.toBeNull();
        expect(profileWrites()).toEqual(['women']);

        mockedApiRequest.mockClear();
        profileRow(null);
        await expect(syncAudienceWithProfile('user-1', null)).resolves.toBeNull();
        profileRow(null, { message: 'denied' });
        await expect(syncAudienceWithProfile('user-1', 'women')).resolves.toBeNull();
        expect(profileWrites()).toEqual([]);
    });

    test('the stored side is applied at start; a choice is stored and, signed out, not sent', async () => {
        getItem.mockResolvedValue('women');
        renderProvider(<AudienceCatalogBar />);
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('women');
        expect(screen.queryByTestId('audience-prompt')).toBeNull();

        fireEvent.press(screen.getByTestId('audience-switch-men'));
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('men');
        expect(setItem).toHaveBeenCalledWith('kezek_audience', 'men');
        expect(profileWrites()).toEqual([]);
    });

    test('until a side is chosen the card asks; a button picks the side, stores it and saves it signed in', async () => {
        signedIn(true);
        renderProvider(<AudienceCatalogBar />);
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('none');
        expect(screen.getByText('Кому подбираем салоны?')).toBeTruthy();

        fireEvent.press(screen.getByTestId('audience-prompt-women'));
        await settle();
        expect(screen.queryByTestId('audience-prompt')).toBeNull();
        expect(screen.getByTestId('audience-switch')).toBeTruthy();
        expect(setItem).toHaveBeenCalledWith('kezek_audience', 'women');
        expect(profileWrites()).toEqual(['women']);
    });

    test('a failed profile save says so; the side still applies on the device', async () => {
        signedIn(true);
        mockedApiRequest.mockRejectedValue(new Error('offline'));
        renderProvider(<AudienceCatalogBar />);
        await settle();
        fireEvent.press(screen.getByTestId('audience-prompt-men'));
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
        expect(screen.getByText('Для женщин здесь пока нет салонов')).toBeTruthy();
        expect(screen.getByText('Этот салон — для женщин')).toBeTruthy();
        fireEvent.press(screen.getByText('Показать салоны для мужчин'));
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('men');
        fireEvent.press(screen.getByText('Показать услуги для женщин'));
        await settle();
        expect(screen.getByTestId('audience').props.children).toBe('women');
    });
});
