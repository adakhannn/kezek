/**
 * The viewer's catalog side on server pages (docs/AUDIENCE_SPLIT.md): the cookie for a guest, the profile
 * for a signed-in client, and the sign-in merge of the cookie into an empty profile.
 */
import { cookies } from 'next/headers';

import { resolveViewerAudience } from '@/lib/clientAudience';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('next/headers', () => ({ cookies: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn() }));

function withCookie(value?: string) {
    jest.mocked(cookies).mockResolvedValue({ get: (name: string) => (name === 'kezek_audience' && value ? { value } : undefined) } as never);
}

function withUser(id: string | null) {
    jest.mocked(createSupabaseServerClient).mockResolvedValue({
        auth: { getUser: jest.fn().mockResolvedValue({ data: { user: id ? { id } : null }, error: null }) },
    } as never);
}

function withProfile(row: { audience: string | null } | null, error: unknown = null) {
    const updateIs = jest.fn().mockResolvedValue({ error: null });
    const updateEq = jest.fn(() => ({ is: updateIs }));
    const update = jest.fn(() => ({ eq: updateEq }));
    const maybeSingle = jest.fn().mockResolvedValue({ data: row, error });
    const select = jest.fn(() => ({ eq: () => ({ maybeSingle }) }));
    jest.mocked(getServiceClient).mockReturnValue({ from: jest.fn(() => ({ select, update })) } as never);
    return { update, updateEq, updateIs };
}

beforeEach(() => jest.clearAllMocks());

// The lists of the home page wait for the side (W-005), so the database is not asked a second time after «who is this».
describe('the choice is read together with the check of who this is', () => {
    const [ME, STRANGER] = [1, 2].map((n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`);
    const CHOICES: Record<string, string> = { [ME]: 'women', [STRANGER]: 'men' };

    function withSession(claimed: string) {
        const token = `h.${Buffer.from(JSON.stringify({ sub: claimed })).toString('base64url')}.s`;
        let check: () => void = () => {};
        const getUser = jest.fn(() => new Promise((resolve) => { check = () => resolve({ data: { user: { id: ME } }, error: null }); }));
        jest.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser, getSession: async () => ({ data: { session: { access_token: token } } }) } } as never);
        const read: string[] = [];
        const eq = (_column: string, id: string) => ({ maybeSingle: async () => { read.push(id); return { data: { audience: CHOICES[id] }, error: null }; } });
        jest.mocked(getServiceClient).mockReturnValue({ from: () => ({ select: () => ({ eq }) }) } as never);
        return { read, check: () => check() };
    }
    const soon = () => new Promise((resolve) => { setImmediate(resolve); });

    test('and is known with it', async () => {
        withCookie();
        const { read, check } = withSession(ME);
        const viewer = resolveViewerAudience();
        await soon();
        expect(read).toEqual([ME]);
        check();
        await expect(viewer).resolves.toEqual({ audience: 'women', signedIn: true });
        expect(read).toEqual([ME]);
    });

    test('what was read for another account is thrown away', async () => {
        withCookie();
        const { read, check } = withSession(STRANGER);
        const viewer = resolveViewerAudience();
        await soon();
        check();
        await expect(viewer).resolves.toEqual({ audience: 'women', signedIn: true });
        expect(read).toEqual([STRANGER, ME]);
    });
});

test('a guest: the cookie decides; nothing is read from profiles', async () => {
    withCookie('men');
    withUser(null);
    const profile = withProfile(null);

    expect(await resolveViewerAudience()).toEqual({ audience: 'men', signedIn: false });
    expect(getServiceClient).not.toHaveBeenCalled();
    expect(profile.update).not.toHaveBeenCalled();
});

test('a guest without a choice sees everything; an unknown cookie value is ignored', async () => {
    withCookie('kids');
    withUser(null);

    expect(await resolveViewerAudience()).toEqual({ audience: null, signedIn: false });
});

test('a guest who chose «Всем» (cookie `all`) sees everything', async () => {
    withCookie('all');
    withUser(null);

    expect(await resolveViewerAudience()).toEqual({ audience: null, signedIn: false });
});

// B-098: «Всем» chosen on the phone was overwritten by the side which the laptop still remembered.
test.each([['women', 'women'], ['all', null]])('a signed-in client: %s of the profile wins over the cookie', async (choice, side) => {
    withCookie('men');
    withUser('user-1');
    const profile = withProfile({ audience: choice });

    expect(await resolveViewerAudience()).toEqual({ audience: side, signedIn: true });
    expect(profile.update).not.toHaveBeenCalled();
});

test.each([['women', 'women'], ['all', null]])('sign-in merge: the cookie %s fills an empty profile, only if it is still empty', async (choice, side) => {
    withCookie(choice);
    withUser('user-1');
    const profile = withProfile({ audience: null });

    expect(await resolveViewerAudience()).toEqual({ audience: side, signedIn: true });
    expect(profile.update).toHaveBeenCalledWith({ audience: choice });
    expect(profile.updateEq).toHaveBeenCalledWith('id', 'user-1');
    expect(profile.updateIs).toHaveBeenCalledWith('audience', null);
});

test('no cookie and an empty profile: everything, nothing written', async () => {
    withCookie();
    withUser('user-1');
    const profile = withProfile({ audience: null });

    expect(await resolveViewerAudience()).toEqual({ audience: null, signedIn: true });
    expect(profile.update).not.toHaveBeenCalled();
});

test('a failed profile read falls back to the cookie', async () => {
    withCookie('men');
    withUser('user-1');
    withProfile(null, { message: 'down' });

    expect(await resolveViewerAudience()).toEqual({ audience: 'men', signedIn: true });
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
