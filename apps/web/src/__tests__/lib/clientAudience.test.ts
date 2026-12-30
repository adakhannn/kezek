/**
 * The viewer's catalog side on server pages (docs/AUDIENCE_SPLIT.md): the cookie for a guest, the profile
 * for a signed-in client, and the sign-in merge of the cookie into an empty profile.
 */
import { cookies } from 'next/headers';

import { readAudienceChoice, resolveViewerAudience } from '@/lib/clientAudience';
import { logWarn } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import { getViewer } from '@/lib/viewer';
import { getViewerAtHand } from '@/lib/viewerAtHand';

jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('@/lib/viewer', () => ({ getViewer: jest.fn() }));
jest.mock('@/lib/viewerAtHand', () => ({ getViewerAtHand: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn() }));

function withCookie(value?: string) {
    jest.mocked(cookies).mockResolvedValue({ get: (name: string) => (name === 'kezek_audience' && value ? { value } : undefined) } as never);
}

/** The page has waited for the truth. */
function person(viewer: unknown) {
    jest.mocked(getViewer).mockResolvedValue(viewer as never);
    jest.mocked(getViewerAtHand).mockResolvedValue({ viewer, memory: null } as never);
}

function guest(status: 'anonymous' | 'unavailable' = 'anonymous') {
    person({ status });
}

/** `account` as it was read with the person; null = it could not be read. */
function signedIn(account: { audience: string | null } | null) {
    person({ status: 'signed-in', user: { id: 'user-1' }, account });
}

function profiles(error: unknown = null) {
    const updateIs = jest.fn().mockResolvedValue({ error });
    const updateEq = jest.fn(() => ({ is: updateIs }));
    const update = jest.fn(() => ({ eq: updateEq }));
    jest.mocked(getServiceClient).mockReturnValue({ from: jest.fn(() => ({ update })) } as never);
    return { update, updateEq, updateIs };
}

beforeEach(() => jest.clearAllMocks());

test.each(['anonymous', 'unavailable'] as const)('a guest (%s): the cookie decides; nothing is asked of profiles', async (status) => {
    withCookie('men');
    guest(status);

    expect(await resolveViewerAudience()).toEqual({ audience: 'men', signedIn: false });
    expect(getServiceClient).not.toHaveBeenCalled();
});

test('a guest without a choice sees everything; an unknown cookie value is ignored', async () => {
    withCookie('kids');
    guest();

    expect(await resolveViewerAudience()).toEqual({ audience: null, signedIn: false });
});

test('a guest who chose «Всем» (cookie `all`) sees everything', async () => {
    withCookie('all');
    guest();

    expect(await resolveViewerAudience()).toEqual({ audience: null, signedIn: false });
});

// B-098: «Всем» chosen on the phone was overwritten by the side which the laptop still remembered.
test.each([['women', 'women'], ['all', null]])('a signed-in client: %s of the profile wins over the cookie', async (choice, side) => {
    withCookie('men');
    signedIn({ audience: choice });

    expect(await resolveViewerAudience()).toEqual({ audience: side, signedIn: true });
    expect(getServiceClient).not.toHaveBeenCalled();
});

test.each([['women', 'women'], ['all', null]])('sign-in merge: the cookie %s fills an empty profile, only if it is still empty', async (choice, side) => {
    withCookie(choice);
    signedIn({ audience: null });
    const profile = profiles();

    expect(await resolveViewerAudience()).toEqual({ audience: side, signedIn: true });
    expect(profile.update).toHaveBeenCalledWith({ audience: choice });
    expect(profile.updateEq).toHaveBeenCalledWith('id', 'user-1');
    expect(profile.updateIs).toHaveBeenCalledWith('audience', null);
});

test('no cookie and an empty profile: everything, nothing written', async () => {
    withCookie();
    signedIn({ audience: null });

    expect(await resolveViewerAudience()).toEqual({ audience: null, signedIn: true });
    expect(getServiceClient).not.toHaveBeenCalled();
});

test('a profile that could not be read: the cookie decides, and nothing is written, for nobody knows whether it is empty', async () => {
    withCookie('men');
    signedIn(null);

    expect(await resolveViewerAudience()).toEqual({ audience: 'men', signedIn: true });
    expect(getServiceClient).not.toHaveBeenCalled();
});

test('a failed merge leaves the page with the choice of the cookie', async () => {
    withCookie('men');
    signedIn({ audience: null });
    profiles({ message: 'down' });
    expect(await resolveViewerAudience()).toEqual({ audience: 'men', signedIn: true });

    jest.mocked(getServiceClient).mockImplementation(() => { throw new Error('no key'); });
    expect(await resolveViewerAudience()).toEqual({ audience: 'men', signedIn: true });
    expect(logWarn).toHaveBeenCalledTimes(2);
});

// W-007: the page does not wait for the profile; what follows it asks for the choice again and copies the cookie then.
test.each([['women', 'men', 'women'], ['all', 'men', null], [null, 'men', 'men'], [null, undefined, null]] as const)(
    'drawn from memory: %s that it remembers, %s in the cookie → %s, and nothing is waited for or written', async (remembered, cookie, side) => {
        withCookie(cookie);
        jest.mocked(getViewer).mockReturnValue(new Promise(() => undefined));
        jest.mocked(getViewerAtHand).mockResolvedValue({ viewer: { status: 'signed-in' }, memory: { audience: remembered } } as never);

        expect(await resolveViewerAudience()).toEqual({ audience: side, signedIn: true });
        expect(getServiceClient).not.toHaveBeenCalled();
    });

test('the choice itself, for the browser to remember: the one of the profile, else of the cookie', async () => {
    withCookie('men');
    signedIn({ audience: 'all' });
    expect(await readAudienceChoice()).toBe('all');
    signedIn({ audience: null });
    const { update } = profiles();
    expect(await readAudienceChoice()).toBe('men');
    expect(update).toHaveBeenCalledWith({ audience: 'men' });
});

describe('audienceSwitchUseful (audit U11)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { audienceSwitchUseful } = require('@shared-client/audience') as typeof import('@shared-client/audience');

    test('a men-only barbershop offers no switch to a man or to someone who has not chosen', () => {
        expect(audienceSwitchUseful(['men', 'men', 'all'], 'men')).toBe(false);
        expect(audienceSwitchUseful(['men', 'all'], null)).toBe(false);
    });

    test('a woman on that page can still switch to see the men\'s services', () => {
        expect(audienceSwitchUseful(['men', 'all'], 'women')).toBe(true);
    });

    test('a salon with services for both sides always offers it', () => {
        expect(audienceSwitchUseful(['women', 'men'], 'women')).toBe(true);
    });
});

describe('sameText (audit U19)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { sameText } = require('@shared-client/sameText') as typeof import('@shared-client/sameText');
    test('a branch named by its address reads the same; a different address does not', () => {
        expect(sameText('ул. Ленина, 5', 'Ул Ленина 5')).toBe(true);
        expect(sameText('ул. Ленина, 5', 'Филиал 1')).toBe(false);
        expect(sameText('', '')).toBe(false);
    });
});
