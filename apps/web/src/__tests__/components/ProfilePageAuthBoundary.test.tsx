/** @jest-environment node */

import { redirect } from 'next/navigation';

import ProfilePage from '@/app/cabinet/profile/page';
import ProfilePageClient from '@/app/cabinet/profile/ProfilePageClient';
import { getShellViewer, type ShellViewer } from '@/lib/shellViewer';

jest.mock('next/navigation', () => ({ redirect: jest.fn() }));
jest.mock('@/lib/shellViewer', () => ({ getShellViewer: jest.fn() }));
jest.mock('@/app/cabinet/profile/ProfilePageClient', () => ({
    __esModule: true,
    default: jest.fn(() => null),
}));

const redirectSignal = new Error('UNIT redirect sentinel');
const roles = { hasDashboard: false, hasAdministrator: true, hasStaff: false, hasCabinet: true, hasAdmin: false };

beforeEach(() => {
    jest.clearAllMocks();
    (redirect as unknown as jest.Mock).mockImplementation(() => { throw redirectSignal; });
});

it('gives the profile to a signed-in person, with their cabinets and nothing else about them', async () => {
    jest.mocked(getShellViewer).mockResolvedValue({ status: 'signed-in', userId: 'unit-profile-user', accountLabel: 'Айгуль', roles, reminder: 'name' });
    const page = await ProfilePage();
    expect(page.type).toBe(ProfilePageClient);
    expect(page.props).toEqual({ roles });
    expect(redirect).not.toHaveBeenCalled();
});

it.each<ShellViewer>([{ status: 'anonymous' }, { status: 'unavailable' }])('sends to the sign-in who is not known: %j', async (viewer) => {
    jest.mocked(getShellViewer).mockResolvedValue(viewer);
    await expect(ProfilePage()).rejects.toBe(redirectSignal);
    expect(redirect).toHaveBeenCalledWith('/auth/sign-in');
    expect(ProfilePageClient).not.toHaveBeenCalled();
});

it('waits for the answer about who has come', async () => {
    let answer: (viewer: ShellViewer) => void = () => {};
    jest.mocked(getShellViewer).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    let settled = false;
    const page = ProfilePage().then((element) => { settled = true; return element; });
    await new Promise((resolve) => { setImmediate(resolve); });
    expect(settled).toBe(false);
    answer({ status: 'signed-in', userId: 'unit-profile-user', accountLabel: null, roles, reminder: null });
    expect((await page).type).toBe(ProfilePageClient);
});
