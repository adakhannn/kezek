/** @jest-environment node */
import { renderToString } from 'react-dom/server';

import AdministratorSharePage from '@/app/administrator/share/page';
import SharePage from '@/app/dashboard/share/page';
import StaffSharePage from '@/app/staff/share/page';
import { ShareKit } from '@/components/share/ShareKit';
import { administratorPage } from '@/lib/administrator/pageAccess';
import { getBizContextForManagers, getStaffPageContext } from '@/lib/authBiz';
import { loadShare } from '@/lib/shareTargets';

jest.mock('server-only', () => ({}), { virtual: true });
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(), getStaffPageContext: jest.fn() }));
jest.mock('@/lib/administrator/pageAccess', () => ({
    administratorPage: jest.fn(),
    chosenBranch: (branches: { id: string }[], wanted?: string) => branches.find(({ id }) => id === wanted) ?? branches[0] ?? null,
}));
jest.mock('@/lib/shareTargets', () => ({ loadShare: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: () => 'service' }));
jest.mock('@/components/share/ShareKit', () => ({ ShareKit: jest.fn(() => null) }));
jest.mock('@/components/LoadFailedNotice', () => ({ LoadFailedNotice: () => 'not loaded' }));
jest.mock('@/app/administrator/NoDesk', () => ({ NoDesk: () => 'no desk' }));

const SHARE = { bookable: true, targets: [], waiting: [], overPlan: [] };
const page = async (element: Promise<React.JSX.Element | null>) => renderToString(await element);
const query = <T,>(value: T) => Promise.resolve(value);
/** What the page hands over to the screen. */
const shown = () => jest.mocked(ShareKit).mock.lastCall?.[0];

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(loadShare).mockResolvedValue(SHARE);
    jest.mocked(getBizContextForManagers).mockResolvedValue({ bizId: 'biz-1' } as never);
    jest.mocked(getStaffPageContext).mockResolvedValue({ bizId: 'biz-1', staffId: 'staff-1' } as never);
    jest.mocked(administratorPage).mockResolvedValue({ admin: 'service', branches: [{ id: 'branch-1', bizId: 'biz-1' }, { id: 'branch-2', bizId: 'biz-2' }] } as never);
});

describe('the owner', () => {
    it('gets the links of their business, opened on the one they came for', async () => {
        await page(SharePage({ searchParams: query({ for: 'branch-1' }) }));
        expect(loadShare).toHaveBeenCalledWith('service', 'biz-1');
        expect(shown()).toEqual({ share: SHARE, cabinet: 'owner', back: '/dashboard', opened: 'branch-1' });
    });

    it('is checked before anything is read', async () => {
        jest.mocked(getBizContextForManagers).mockRejectedValue(new Error('UNAUTHORIZED'));
        await expect(SharePage({ searchParams: query({}) })).rejects.toThrow('UNAUTHORIZED');
        expect(loadShare).not.toHaveBeenCalled();
    });
});

describe('a master', () => {
    it('gets their own link and nobody else’s', async () => {
        await page(StaffSharePage());
        expect(loadShare).toHaveBeenCalledWith('service', 'biz-1', { staffId: 'staff-1' });
        expect(shown()).toEqual({ share: SHARE, cabinet: 'master', back: '/staff' });
    });

    it('without a cabinet reads nothing: the layout says what to do', async () => {
        jest.mocked(getStaffPageContext).mockResolvedValue(null);
        expect(await page(StaffSharePage())).toBe('');
        expect(loadShare).not.toHaveBeenCalled();
    });
});

describe('an administrator', () => {
    it('gets the business of the chosen branch and only their branches in it', async () => {
        await page(AdministratorSharePage({ searchParams: query({ branch: 'branch-2' }) }));
        expect(administratorPage).toHaveBeenCalledWith('/administrator/share');
        expect(loadShare).toHaveBeenCalledWith('service', 'biz-2', { branchIds: ['branch-1', 'branch-2'] });
        expect(shown()).toEqual({ share: SHARE, cabinet: 'administrator', back: '/administrator?branch=branch-2', opened: 'branch-2', withQr: false });
    });

    it('comes by «QR мастера»: the code is on the screen at once, of a master of the branch they work in, else of the branch itself', async () => {
        // Two branches may share a name, so a master is found by the branch itself.
        const branches = [{ id: 'branch-1', bizId: 'biz-1', name: 'Салон' }, { id: 'branch-2', bizId: 'biz-1', name: 'Салон' }];
        jest.mocked(administratorPage).mockResolvedValue({ admin: 'service', branches } as never);
        const master = (id: string, branchId: string) => ({ kind: 'master', id, branch: 'Салон', branchId });
        const opened = async (targets: object[]) => {
            jest.mocked(loadShare).mockResolvedValue({ ...SHARE, targets } as never);
            await page(AdministratorSharePage({ searchParams: query({ branch: 'branch-2', qr: '1' }) }));
            return [shown()?.opened, shown()?.withQr];
        };
        expect(await opened([{ kind: 'branch', id: 'branch-2', branch: null }, master('in-the-first', 'branch-1'), master('in-the-second', 'branch-2')])).toEqual(['in-the-second', true]);
        expect(await opened([master('in-the-first', 'branch-1')])).toEqual(['branch-2', true]);
    });

    it('without a branch reads nothing', async () => {
        jest.mocked(administratorPage).mockResolvedValue({ admin: 'service', branches: [] } as never);
        expect(await page(AdministratorSharePage({ searchParams: query({}) }))).toBe('no desk');
        expect(loadShare).not.toHaveBeenCalled();
    });
});

it.each([
    ['the owner', () => SharePage({ searchParams: query({}) })],
    ['a master', () => StaffSharePage()],
    ['an administrator', () => AdministratorSharePage({ searchParams: query({}) })],
])('%s is told when the links were not read', async (_who, open) => {
    jest.mocked(loadShare).mockResolvedValue(null);
    expect(await page(open())).toBe('not loaded');
    expect(ShareKit).not.toHaveBeenCalled();
});
