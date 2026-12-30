/** What the header, its menu and the reminders are told about the person (lib/shellViewer). */
import { getShellViewer } from '@/lib/shellViewer';
import { getViewer } from '@/lib/viewer';
import type { ViewerAccount } from '@/lib/viewerAccount';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/viewer', () => ({ getViewer: jest.fn() }));

const NOBODY = { hasDashboard: false, hasStaff: false, hasAdministrator: false, hasCabinet: true, hasAdmin: false };

function signedIn(account: Partial<ViewerAccount> | null, user: { id: string; email?: string; phone?: string } = { id: 'u1' }) {
    jest.mocked(getViewer).mockResolvedValue({
        status: 'signed-in',
        user,
        account: account && { superAdmin: false, owner: false, staffCard: false, staffRole: false, administrator: false, fullName: 'Aida', telegram: true, audience: null, ...account },
    });
    return getShellViewer();
}

test.each(['unavailable', 'anonymous'] as const)('%s is passed on', async (status) => {
    jest.mocked(getViewer).mockResolvedValue({ status });
    await expect(getShellViewer()).resolves.toEqual({ status });
});

test('a client has their own cabinet only', async () => {
    await expect(signedIn({})).resolves.toEqual({ status: 'signed-in', userId: 'u1', accountLabel: 'Aida', roles: NOBODY, reminder: null });
});

test.each<[string, Partial<ViewerAccount>, Partial<typeof NOBODY>]>([
    ['an owner or a co-owner', { owner: true }, { hasDashboard: true }],
    ['a master with a card', { staffCard: true }, { hasStaff: true }],
    ['a master with the role only', { staffRole: true }, { hasStaff: true }],
    ['an administrator of a branch', { administrator: true }, { hasAdministrator: true }],
    ['who owns a place and works in it', { owner: true, staffCard: true, staffRole: true }, { hasDashboard: true, hasStaff: true }],
    ['the platform admin, who gets no dashboard of a business', { superAdmin: true, owner: true }, { hasAdmin: true }],
])('the cabinets of %s', async (_name, account, roles) => {
    await expect(signedIn(account)).resolves.toMatchObject({ roles: { ...NOBODY, ...roles } });
});

test('the label is the name, else the e-mail, else the phone', async () => {
    await expect(signedIn({ fullName: null }, { id: 'u2', email: 'u2@example.test', phone: '996500000000' })).resolves.toMatchObject({ accountLabel: 'u2@example.test' });
    await expect(signedIn({ fullName: null }, { id: 'u2', phone: '996500000000' })).resolves.toMatchObject({ accountLabel: '996500000000' });
    await expect(signedIn({ fullName: null })).resolves.toMatchObject({ accountLabel: null });
});

test('one reminder at most: a missing name wins over Telegram; the platform admin gets none', async () => {
    await expect(signedIn({ telegram: false })).resolves.toMatchObject({ reminder: 'telegram' });
    await expect(signedIn({ telegram: false, fullName: null })).resolves.toMatchObject({ reminder: 'name' });
    await expect(signedIn({ telegram: false, fullName: null, superAdmin: true })).resolves.toMatchObject({ reminder: null });
});

test('an account that could not be read: signed in all the same, no cabinets for now and nothing to be reminded of', async () => {
    await expect(signedIn(null, { id: 'u6', email: 'u6@example.test' })).resolves.toEqual({
        status: 'signed-in', userId: 'u6', accountLabel: 'u6@example.test', roles: NOBODY, reminder: null,
    });
});
