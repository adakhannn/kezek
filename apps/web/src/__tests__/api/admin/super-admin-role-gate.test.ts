/**
 * Every super-admin-only endpoint answers the same way at the role gate:
 * 401 without a session, 503 when the role lookup fails, 403 for an ordinary user.
 * A failed lookup must never be reported as a client error (400) or as "no access" (403),
 * and no privileged client may be touched before the gate passes.
 */
jest.mock('@supabase/ssr', () => ({ createServerClient: jest.fn() }));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
jest.mock('next/headers', () => ({ cookies: jest.fn(async () => ({ get: () => undefined, getAll: () => [] })) }));
jest.mock('@/lib/supabaseHelpers', () => ({
    createSupabaseServerClient: jest.fn(),
    createSupabaseAdminClient: jest.fn(),
}));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';

import { POST as businessApplicationStatus } from '@/app/admin/api/business-applications/[id]/status/route';
import { POST as branchLimit } from '@/app/admin/api/businesses/[id]/branch-limit/route';
import { POST as branchDelete } from '@/app/admin/api/businesses/[id]/branches/[branchId]/delete/route';
import { GET as branchScheduleGet, POST as branchSchedulePost } from '@/app/admin/api/businesses/[id]/branches/[branchId]/schedule/route';
import { POST as branchCreate } from '@/app/admin/api/businesses/[id]/branches/create/route';
import { POST as businessDelete } from '@/app/admin/api/businesses/[id]/delete/route';
import { POST as membersAdd } from '@/app/admin/api/businesses/[id]/members/add/route';
import { GET as ownerList } from '@/app/admin/api/businesses/[id]/owner/list/route';
import { POST as ownerSave } from '@/app/admin/api/businesses/[id]/owner/save/route';
import { PATCH as businessUpdate } from '@/app/admin/api/businesses/[id]/update/route';
import { POST as businessCreate } from '@/app/admin/api/businesses/create/route';
import { POST as categoryDelete } from '@/app/admin/api/categories/[id]/delete/route';
import { POST as categoryUpdate } from '@/app/admin/api/categories/[id]/update/route';
import { POST as categoryCreate } from '@/app/admin/api/categories/create/route';
import { GET as categoriesExisting } from '@/app/admin/api/categories/existing/route';
import { GET as categoriesList } from '@/app/admin/api/categories/list/route';
import { GET as ratingConfigGet, POST as ratingConfigPost } from '@/app/admin/api/rating-config/route';
import { POST as roleApplicationStatus } from '@/app/admin/api/role-applications/[id]/status/route';
import { GET as roleApplications } from '@/app/admin/api/role-applications/route';
import { POST as roleDelete } from '@/app/admin/api/roles/[id]/delete/route';
import { POST as roleUpdate } from '@/app/admin/api/roles/[id]/update/route';
import { POST as roleCreate } from '@/app/admin/api/roles/create/route';
import { GET as rolesList } from '@/app/admin/api/roles/list/route';
import { POST as sendMagicLink } from '@/app/admin/api/users/[id]/send-magic-link/route';
import { POST as userUpdateBasic } from '@/app/admin/api/users/[id]/update-basic/route';
import { POST as userCreate } from '@/app/admin/api/users/create/route';
import { GET as usersList } from '@/app/admin/api/users/list/route';
import { GET as usersSearch } from '@/app/admin/api/users/search/route';
import { runAdminHealthCheckHttp } from '@/lib/adminHealthCheckHttpService';
import { runInitializeRatingsHttp } from '@/lib/initializeRatingsHttpService';
import { runPromotionsDebugHttp } from '@/lib/promotionsDebugHttpService';
import { runRatingsJobsHttp, runRatingsStatusHttp } from '@/lib/ratingsAdminHttpService';
import { runRatingsDebugEntitiesHttp } from '@/lib/ratingsDebugEntitiesHttpService';
import { runRatingsManualRecalculateHttp } from '@/lib/ratingsManualRecalculateHttpService';
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

type Handler = (req: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

const BIZ_ID = '11111111-1111-4111-8111-111111111111';
const BRANCH_ID = '22222222-2222-4222-8222-222222222222';

const routes: Array<[string, unknown, string]> = [
    ['business application status', businessApplicationStatus, 'POST'],
    ['business branch limit', branchLimit, 'POST'],
    ['branch delete', branchDelete, 'POST'],
    ['branch schedule read', branchScheduleGet, 'GET'],
    ['branch schedule write', branchSchedulePost, 'POST'],
    ['branch create', branchCreate, 'POST'],
    ['business delete', businessDelete, 'POST'],
    ['business member add', membersAdd, 'POST'],
    ['business owner list', ownerList, 'GET'],
    ['business owner save', ownerSave, 'POST'],
    ['business update', businessUpdate, 'PATCH'],
    ['business create', businessCreate, 'POST'],
    ['category delete', categoryDelete, 'POST'],
    ['category update', categoryUpdate, 'POST'],
    ['category create', categoryCreate, 'POST'],
    ['existing categories', categoriesExisting, 'GET'],
    ['category list', categoriesList, 'GET'],
    ['rating config read', ratingConfigGet, 'GET'],
    ['rating config write', ratingConfigPost, 'POST'],
    ['role application status', roleApplicationStatus, 'POST'],
    ['role applications', roleApplications, 'GET'],
    ['role delete', roleDelete, 'POST'],
    ['role update', roleUpdate, 'POST'],
    ['role create', roleCreate, 'POST'],
    ['role list', rolesList, 'GET'],
    ['send magic link', sendMagicLink, 'POST'],
    ['user update basic', userUpdateBasic, 'POST'],
    ['user create', userCreate, 'POST'],
    ['user list', usersList, 'GET'],
    ['user search', usersSearch, 'GET'],
    ['health check', runAdminHealthCheckHttp, 'GET'],
    ['initialize ratings', runInitializeRatingsHttp, 'POST'],
    ['promotions debug', runPromotionsDebugHttp, 'GET'],
    ['ratings jobs', runRatingsJobsHttp, 'GET'],
    ['ratings status', runRatingsStatusHttp, 'GET'],
    ['ratings debug entities', runRatingsDebugEntitiesHttp, 'GET'],
    ['ratings manual recalculate', runRatingsManualRecalculateHttp, 'POST'],
];

type Scenario = 'no-session' | 'lookup-error' | 'not-super-admin';

function setup(scenario: Scenario) {
    const client = {
        auth: {
            getUser: jest.fn(async () => (scenario === 'no-session'
                ? { data: { user: null }, error: null }
                : { data: { user: { id: 'ordinary-user' } }, error: null })),
        },
        from: jest.fn(() => { throw new Error('data read before the role gate'); }),
        rpc: jest.fn(async (fn: string) => {
            if (fn !== 'is_super_admin') throw new Error(`unexpected rpc ${fn} before the role gate`);
            return scenario === 'lookup-error'
                ? { data: null, error: { message: 'connection reset', code: '08006' } }
                : { data: false, error: null };
        }),
    };
    const privileged = {
        from: jest.fn(() => { throw new Error('privileged read before the role gate'); }),
        rpc: jest.fn(),
        auth: { admin: { getUserById: jest.fn(), createUser: jest.fn(), updateUserById: jest.fn(), deleteUser: jest.fn() } },
    };
    jest.mocked(createServerClient).mockReturnValue(client as never);
    jest.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    jest.mocked(createClient).mockReturnValue(privileged as never);
    jest.mocked(createSupabaseAdminClient).mockReturnValue(privileged as never);
    jest.mocked(getServiceClient).mockReturnValue(privileged as never);
    return { client, privileged };
}

const expected: Array<[Scenario, number]> = [
    ['no-session', 401],
    ['lookup-error', 503],
    ['not-super-admin', 403],
];

describe.each(routes)('%s super-admin role gate', (_name, handler, method) => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test.each(expected)('%s answers %i without touching data', async (scenario, status) => {
        const { client, privileged } = setup(scenario);
        const url = `http://localhost/admin/api/test?bizId=${BIZ_ID}&branchId=${BRANCH_ID}&q=test`;
        const request = new Request(url, method === 'GET'
            ? { method }
            : { method, body: '{}', headers: { 'content-type': 'application/json' } });
        const response = await (handler as Handler)(request, {
            params: Promise.resolve({ id: BIZ_ID, branchId: BRANCH_ID }),
        });

        expect(response.status).toBe(status);
        const body = (await response.json()) as { ok?: boolean; error?: string; code?: string };
        expect(body.ok).toBe(false);
        if (scenario === 'lookup-error') {
            expect(JSON.stringify(body)).not.toContain('connection reset');
        }
        if (scenario !== 'no-session') {
            expect(client.rpc).toHaveBeenCalledWith('is_super_admin');
        }
        expect(client.from).not.toHaveBeenCalled();
        expect(privileged.from).not.toHaveBeenCalled();
        expect(privileged.rpc).not.toHaveBeenCalled();
        expect(privileged.auth.admin.getUserById).not.toHaveBeenCalled();
        expect(privileged.auth.admin.createUser).not.toHaveBeenCalled();
    });
});

describe('business create keeps the code its form reads', () => {
    test.each([
        ['no-session', 401, 'unauthorized'],
        ['lookup-error', 503, 'role_check_failed'],
        ['not-super-admin', 403, 'forbidden'],
    ] as const)('%s → %i %s', async (scenario, status, code) => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        setup(scenario);
        const response = await businessCreate(new Request('http://localhost/admin/api/businesses/create', {
            method: 'POST',
            body: '{}',
        }));
        expect(response.status).toBe(status);
        const body = (await response.json()) as { ok: boolean; code: string; error?: string };
        expect(body).toMatchObject({ ok: false, code });
        expect(typeof body.error).toBe('string');
        jest.restoreAllMocks();
    });
});
