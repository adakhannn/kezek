/** @jest-environment jsdom */
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { render, screen } from '@testing-library/react';

import AdminHomePage from '@/app/admin/page';
import BusinessApplicationsPage from '@/app/admin/business-applications/page';
import CategoriesPage from '@/app/admin/categories/page';
import BusinessesPage from '@/app/admin/businesses/page';
import NewBusinessPage from '@/app/admin/businesses/new/page';
import MembersPage from '@/app/admin/businesses/[id]/members/page';
import NewMemberPage from '@/app/admin/businesses/[id]/members/new/page';
import RolesPage from '@/app/admin/roles/page';
import RoleEditPage from '@/app/admin/roles/[id]/page';
import NewRolePage from '@/app/admin/roles/new/page';

// Server pages run under jsdom here; the real runtime has no window, so the
// browser guard in env getters is bypassed for these server-component tests.
jest.mock('@/lib/env', () => ({
    ...jest.requireActual('@/lib/env'),
    getSupabaseServiceRoleKey: () => 'test-service-key',
    isSupabaseServiceRoleConfigured: () => true,
}));

/** Header names read by the page; the auth client reads only `authorization` (the mobile Bearer token). */
const mockHeaderReads: string[] = [];

jest.mock('@supabase/ssr', () => ({ createServerClient: jest.fn() }));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
jest.mock('next/headers', () => ({
    cookies: jest.fn(async () => ({ get: () => undefined })),
    headers: jest.fn(async () => {
        const real = new Headers({ host: 'synthetic.invalid' });
        return { get: (name: string) => { mockHeaderReads.push(name.toLowerCase()); return real.get(name); } };
    }),
}));
jest.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); } }));
jest.mock('@/app/_components/i18n/server', () => ({
    getServerLocale: jest.fn(async () => 'ru'),
    getT: () => (key: string, fallback?: string) => fallback ?? key,
}));
jest.mock('@/app/admin/_components/AdminEntityFlowTabs', () => ({ AdminEntityFlowTabs: () => null }));
jest.mock('@/app/admin/businesses/new/ManualBusinessCreateForm', () => ({ ManualBusinessCreateForm: () => <div data-testid="new-business" /> }));
jest.mock('@/app/admin/businesses/[id]/members/MembersClient', () => ({
    __esModule: true,
    default: ({ canManage }: { canManage: boolean }) => <div data-testid="members">{canManage ? 'manage' : 'read-only'}</div>,
}));
jest.mock('@/app/admin/businesses/[id]/members/new/NewMemberExisting', () => ({
    __esModule: true, default: () => <div data-testid="new-member" />,
}));
jest.mock('@/app/admin/roles/RolesClient', () => ({ __esModule: true, default: () => <div data-testid="roles" /> }));
jest.mock('@/app/admin/roles/[id]/EditRoleClient', () => ({ __esModule: true, default: () => <div data-testid="edit-role" /> }));
jest.mock('@/app/admin/roles/new/RolesNewClient', () => ({ __esModule: true, default: () => <div data-testid="new-role" /> }));
jest.mock('@/components/admin/categories/DeleteCategoryButton', () => ({ DeleteCategoryButton: () => null }));

const bizId = '10000000-0000-4000-8000-000000000001';
const params = () => ({ params: Promise.resolve({ id: bizId }) });
type RpcResult = { data: unknown; error: Error | null };
const result = (data: unknown, error: Error | null = null): RpcResult => ({ data, error });
let superRole: RpcResult;
let ownerRole: RpcResult;
let adminRole: RpcResult;
const getUser = jest.fn();
const rpc = jest.fn();
const sessionFrom = jest.fn();
const privilegedFrom = jest.fn();
const session = { auth: { getUser }, rpc, from: sessionFrom };

function query(table: string) {
    if (table === 'user_roles_with_user') throw new Error('Unbound legacy role lookup is forbidden');
    const response = result(table === 'roles' ? { id: bizId, key: 'staff', name: 'Synthetic role' }
        : table === 'businesses' ? [] : table === 'rating_global_config' ? null : []);
    const chain = {
        select: jest.fn().mockReturnThis(), eq: jest.fn().mockReturnThis(), order: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(), in: jest.fn().mockReturnThis(), neq: jest.fn().mockReturnThis(),
        gte: jest.fn().mockReturnThis(), lt: jest.fn().mockReturnThis(), returns: jest.fn().mockReturnThis(),
        maybeSingle: jest.fn(async () => response),
        then: (resolve: (value: RpcResult) => unknown) => Promise.resolve(response).then(resolve),
    };
    return chain;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockHeaderReads.length = 0;
    superRole = result(true);
    ownerRole = result(false);
    adminRole = result(false);
    getUser.mockResolvedValue({ data: { user: { id: 'verified-global-only-admin' } }, error: null });
    rpc.mockImplementation(async (name: string, args?: { p_role_key: string; p_biz_id: string }) => {
        if (name === 'is_super_admin') return superRole;
        if (name === 'categories_with_usage_v2') return result([]);
        if (name === 'has_role' && args?.p_biz_id === bizId) return args.p_role_key === 'owner' ? ownerRole : adminRole;
        throw new Error(`Unexpected RPC: ${name}`);
    });
    sessionFrom.mockImplementation(query);
    privilegedFrom.mockImplementation(query);
    (createServerClient as jest.Mock).mockReturnValue(session);
    (createClient as jest.Mock).mockReturnValue({ from: privilegedFrom });
});

const pages = [
    { name: 'home', run: () => AdminHomePage(), allowed: () => screen.getByRole('heading', { name: 'Панель администратора' }) },
    { name: 'business applications', run: () => BusinessApplicationsPage(), allowed: () => screen.getByRole('heading', { name: 'admin.businessApplications.title' }) },
    { name: 'new business', run: () => NewBusinessPage(), allowed: () => screen.getByTestId('new-business') },
    { name: 'categories', run: () => CategoriesPage(), allowed: () => screen.getByRole('heading', { name: 'Категории бизнеса' }) },
    { name: 'businesses', run: () => BusinessesPage(), allowed: () => screen.getByRole('heading', { name: 'Бизнесы' }) },
    { name: 'members', run: () => MembersPage(params()), allowed: () => screen.getByTestId('members') },
    { name: 'new member', run: () => NewMemberPage(params()), allowed: () => screen.getByTestId('new-member') },
    { name: 'roles', run: () => RolesPage(), allowed: () => screen.getByTestId('roles') },
    { name: 'edit role', run: () => RoleEditPage(params()), allowed: () => screen.getByTestId('edit-role') },
    { name: 'new role', run: () => NewRolePage(), allowed: () => screen.getByTestId('new-role') },
];

async function visit(run: () => Promise<React.ReactNode>) {
    try { render(await run()); } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('REDIRECT:/auth/sign-in?')) throw error;
    }
}
function expectNoProtectedReads() {
    expect(sessionFrom).not.toHaveBeenCalled();
    expect(privilegedFrom).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();
    // Only the caller's own credentials (a mobile Bearer token) may be read before access is decided.
    expect(mockHeaderReads.filter((name) => name !== 'authorization')).toEqual([]);
    expect(rpc.mock.calls.every(([name]) => name === 'is_super_admin' || name === 'has_role')).toBe(true);
}

test('an application whose contacts are erased says so, with no empty contact and phone (20261231890000)', async () => {
    const row = {
        id: 'a1', contact_name: 'Synthetic person', phone: '+996555000001', email: null, business_name: 'Kept', category: null, comment: null, status: 'approved',
        applicant_user_id: null, created_at: '2026-12-01T05:00:00Z', created_business_id: null, directory_links: {}, prior_submission_count: 0, risk_flags: [],
    };
    privilegedFrom.mockImplementation((table: string) => {
        const chain = query(table);
        if (table === 'business_registration_applications') {
            const rows = result([row, { ...row, id: 'a2', business_name: 'Erased', contact_name: '', phone: '' }]);
            chain.then = (resolve) => Promise.resolve(rows).then(resolve);
        }
        return chain;
    });
    await visit(() => BusinessApplicationsPage());
    expect(screen.getByText('Kept')).toBeTruthy();
    expect(screen.getByText('Erased')).toBeTruthy();
    expect(screen.getAllByText('admin.businessApplications.contactsErased')).toHaveLength(1);
    expect(screen.getAllByText('admin.businessApplications.contact:')).toHaveLength(1);
    expect(screen.getAllByText('admin.businessApplications.phone:')).toHaveLength(1);
});

describe.each(pages)('$name server page access', ({ run, allowed }) => {
    test('accepts a global-only admin using the verified session RPC, without a role-table lookup', async () => {
        await visit(run);
        expect(allowed()).toBeTruthy();
        expect(rpc).toHaveBeenCalledWith('is_super_admin');
        expect(getUser.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]);
        expect(sessionFrom).not.toHaveBeenCalledWith('user_roles_with_user');
    });
    test.each(['missing', 'error-with-stale-user'] as const)('rejects %s before checking roles or reading data', async mode => {
        getUser.mockResolvedValue({ data: { user: mode === 'missing' ? null : { id: 'stale-user' } }, error: mode === 'missing' ? null : new Error('expired') });
        await visit(run);
        expect(rpc).not.toHaveBeenCalled();
        expectNoProtectedReads();
    });
    test.each([
        ['denied', false, null], ['error with true', true, new Error('unavailable')],
        ['string true', 'true', null], ['null', null, null],
    ])('rejects %s role result before protected reads', async (_name, data, error) => {
        superRole = result(data, error as Error | null);
        await visit(run);
        expectNoProtectedReads();
    });
    test('closes access on a thrown role lookup failure', async () => {
        rpc.mockRejectedValueOnce(new Error('transport unavailable'));
        await visit(run);
        expectNoProtectedReads();
    });
});

describe.each([
    { name: 'member list', run: () => MembersPage(params()), marker: 'members' },
    { name: 'new member', run: () => NewMemberPage(params()), marker: 'new-member' },
])('$name business alternatives', ({ run, marker }) => {
    test('retains exact-business owner access without a platform role', async () => {
        superRole = result(false);
        ownerRole = result(true);
        await visit(run);
        expect(screen.getByTestId(marker)).toBeTruthy();
        if (marker === 'members') expect(screen.getByTestId(marker).textContent).toBe('manage');
        expect(rpc).toHaveBeenCalledWith('has_role', { p_role_key: 'owner', p_biz_id: bizId });
    });
    test('does not ask for the retired role admin (audit A11 step 2)', async () => {
        superRole = result(false);
        adminRole = result(true);
        await visit(run);
        expect(screen.queryByTestId(marker)).toBeNull();
        expect(rpc).not.toHaveBeenCalledWith('has_role', { p_role_key: 'admin', p_biz_id: bizId });
    });
    test.each([
        ['owner error', result(true, new Error('DB unavailable')), result(true)],
        ['string owner', result('true'), result(false)],
        ['null owner', result(null), result(true)],
    ])('rejects %s instead of treating an unknown role result as permission', async (_label, owner, admin) => {
        superRole = result(false); ownerRole = owner as RpcResult; adminRole = admin as RpcResult;
        await visit(run);
        expect(screen.queryByTestId(marker)).toBeNull();
        expectNoProtectedReads();
    });
});

test('a platform-only member viewer does not gain business management permission', async () => {
    await visit(() => MembersPage(params()));
    expect(screen.getByTestId('members').textContent).toBe('read-only');
    expect(screen.queryByRole('link', { name: 'Добавить участника' })).toBeNull();
});
test('a platform viewer still fails closed when business management rights cannot be verified', async () => {
    ownerRole = result(true, new Error('unavailable'));
    await visit(() => MembersPage(params()));
    expectNoProtectedReads();
});
