import { NextResponse } from 'next/server';

import { asDbClient } from '@/__tests__/helpers/dbClientMock';
import { clearSupabaseAuthCookies, endSession } from '@/lib/authSignOutService';
import { logWarn } from '@/lib/log';

jest.mock('@/lib/log', () => ({ logWarn: jest.fn() }));

describe('the session is ended at Supabase Auth', () => {
    const signOut = jest.fn();
    const end = (session: { access_token: string } | null) => endSession({
        userClient: asDbClient({ auth: { getSession: async () => ({ data: { session }, error: null }) } }),
        admin: asDbClient({ auth: { admin: { signOut } } }),
    });
    beforeEach(() => jest.clearAllMocks());

    test('with the token of the browser', async () => {
        signOut.mockResolvedValue({ data: null, error: null });
        await end({ access_token: 'theirs' });
        expect(signOut.mock.calls).toEqual([['theirs']]);
        expect(logWarn).not.toHaveBeenCalled();
    });

    test('nobody is signed in: nothing to end', async () => {
        await end(null);
        expect(signOut).not.toHaveBeenCalled();
    });

    test.each([[401, 0], [403, 0], [404, 0], [429, 1], [500, 1], [undefined, 1]])('refused with %s: %i warnings, and the browser forgets it all the same', async (status, warnings) => {
        signOut.mockResolvedValue({ data: null, error: { status, message: 'refused' } });
        await expect(end({ access_token: 'theirs' })).resolves.toBeUndefined();
        expect(logWarn).toHaveBeenCalledTimes(warnings);
    });
});

// The chosen staff card (ARCH-02), what the browser remembers of the person (W-007) and the copies (B-118). The language belongs to the device.
test('the answer takes the session and everything of the person out of the browser', () => {
    const taken = clearSupabaseAuthCookies(NextResponse.json({})).headers.getSetCookie();
    expect(taken.map((cookie) => cookie.split('=')[0]).sort()).toEqual([
        'kezek_audience', 'kezek_audience_kept', 'kezek_guest_visit', 'kezek_guest_visit_kept', 'kezek_staff_id', 'kezek_viewer', 'kezek_viewer_kept', 'kezek_visit_ahead',
        'kezek_visit_ahead_kept', 'sb-test-auth-token', 'sb-test-auth-token-code-verifier',
    ]);
    for (const cookie of taken) expect(cookie).toMatch(/^[^=]+=; Path=\/;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/);
});
