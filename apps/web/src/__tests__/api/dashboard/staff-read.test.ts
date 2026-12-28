import { GET as getDetail } from '@/app/api/dashboard/staff/[id]/route';
import { GET as getScheduleContext } from '@/app/api/dashboard/staff/[id]/schedule-context/route';
import { GET as getList } from '@/app/api/dashboard/staff/route';
import { createMockRequest, expectErrorResponse, expectSuccessResponse } from '../testHelpers';

import { getBizContextForManagers } from '@/lib/authBiz';
import { loadDashboardStaffDetail, loadDashboardStaffList, loadDashboardStaffScheduleContext } from '@/lib/dashboardStaffReadService';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';

jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/staffApplicationSummary', () => ({ loadStaffApplicationSummary: jest.fn(async () => ({ pending: 2 })) }));
jest.mock('@/lib/staffPrivateFields', () => ({ readStaffPrivateFields: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));

const staffId = '11111111-1111-4111-8111-111111111111';
const bizId = '22222222-2222-4222-8222-222222222222';

/** A PostgREST builder whose every filter returns itself and which resolves to `result`. */
function builder(result: { data: unknown; error: unknown }) {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order', 'limit', 'returns', 'in', 'gt']) chain[method] = jest.fn(() => chain);
    chain.maybeSingle = jest.fn(async () => result);
    chain.then = (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve);
    return chain;
}

function client(tables: Record<string, { data: unknown; error: unknown }>) {
    return { from: jest.fn((table: string) => builder(tables[table] ?? { data: null, error: null })) };
}

beforeEach(() => {
    jest.clearAllMocks();
});

describe('GET /api/dashboard/staff (the app\'s /dashboard/staff)', () => {
    test('the staff of the current business, pending invitations and the business name', async () => {
        const supabase = client({ staff: { data: [{ id: staffId, full_name: 'A', is_active: true, branch_id: 'b', branches: { name: 'Центр' } }], error: null } });
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase, bizId, userId: 'u', business: { name: 'Low Fade', city: null } });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(client({
            staff_invitations: { data: [{ staff_id: staffId }, { staff_id: staffId }], error: null },
            staff_invitation_links: { data: [{ staff_id: staffId, created_at: '2026-12-26', expires_at: '2027-01-02' }], error: null },
        }));

        const data = await expectSuccessResponse(await getList(), 200);

        expect(data).toMatchObject({
            rows: [{ id: staffId, full_name: 'A', is_active: true, branch_id: 'b', branches: { name: 'Центр' } }],
            pendingInvitationStaffIds: [staffId],
            staffApplications: { pending: 2 },
            business: { name: 'Low Fade', city: null },
        });
        expect(supabase.from).toHaveBeenCalledWith('staff');
    });

    test('who can be booked: a service on sale and a week with hours', async () => {
        const [ready, bare] = [staffId, '33333333-3333-4333-8333-333333333333'];
        const card = (id: string) => ({ id, full_name: 'A', is_active: true, branch_id: 'b', user_id: null, branches: null });
        const supabase = client({ staff: { data: [card(ready), card(bare)], error: null } });
        const week = (staff_id: string, days: unknown) => ({ staff_id, effective_from: '2026-01-01', revision: 1, days });
        const tables = {
            service_staff: { data: [{ staff_id: ready }], error: null },
            staff_schedule_versions: { data: [week(ready, { 1: { intervals: [{ start: '09:00', end: '18:00' }], breaks: [] } }), week(bare, {})], error: null as unknown },
        };
        const admin = client(tables);
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(admin);
        const load = () => loadDashboardStaffList({ supabase: supabase as never, bizId, tz: 'Asia/Bishkek' });
        await expect(load()).resolves.toMatchObject({ data: { rows: [{ id: ready, has_services: true, has_schedule: true }, { id: bare, has_services: false, has_schedule: false }] } });
        // Only this business, and only services that are sold.
        const links = admin.from.mock.results[admin.from.mock.calls.findIndex(([table]) => table === 'service_staff')].value as Record<string, jest.Mock>;
        expect(links.eq.mock.calls).toEqual(expect.arrayContaining([['service.biz_id', bizId], ['service.active', true], ['is_active', true]]));

        // One of the reads failed: nobody is called unready.
        tables.staff_schedule_versions.error = { message: 'boom' };
        await expect(load()).resolves.toMatchObject({ ok: true, data: { rows: [{ has_services: null, has_schedule: null }, { has_services: null, has_schedule: null }] } });
    });

    test('contacts closed to `authenticated` come from the service role, limited to this business and to the cards the manager sees', async () => {
        const supabase = client({ staff: { data: [{ id: staffId, full_name: 'A', is_active: true, branch_id: 'b', user_id: null, branches: null }], error: null } });
        const admin = client({
            staff: { data: [{ id: staffId, email: 'a@example.kg', phone: '+996555000111' }, { id: 'hidden-by-rls', email: 'b@example.kg', phone: '+996555000222' }], error: null },
            staff_invitations: { data: [], error: null },
        });
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase, bizId, userId: 'u', business: null });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(admin);

        const data = await expectSuccessResponse(await getList(), 200);

        // The user's own read must not ask for email/phone: PostgREST refuses the whole query (42501).
        const userSelect = (supabase.from.mock.results[0].value as { select: jest.Mock }).select.mock.calls[0][0] as string;
        expect(userSelect.split(',')).not.toEqual(expect.arrayContaining(['email']));
        expect(userSelect.split(',')).not.toEqual(expect.arrayContaining(['phone']));
        const adminStaff = admin.from.mock.results.find((_, i) => admin.from.mock.calls[i][0] === 'staff')!.value as Record<string, jest.Mock>;
        expect(adminStaff.eq).toHaveBeenCalledWith('biz_id', bizId);
        expect(data).toMatchObject({ rows: [{ id: staffId, email: 'a@example.kg', phone: '+996555000111', has_account: false }] });
        expect(JSON.stringify(data)).not.toContain('b@example.kg');
    });

    test('a failed contacts read is a 500 as well', async () => {
        const supabase = client({ staff: { data: [{ id: staffId, full_name: 'A', is_active: true, branch_id: 'b', user_id: null, branches: null }], error: null } });
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase, bizId, userId: 'u', business: null });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(client({ staff: { data: null, error: { message: 'boom' } } }));

        await expectErrorResponse(await getList(), 500, 'internal');
    });

    test('a failed staff read is a 500, not an empty team', async () => {
        const supabase = client({ staff: { data: null, error: { message: 'boom' } } });
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase, bizId, userId: 'u', business: null });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(client({}));

        await expectErrorResponse(await getList(), 500, 'internal');
    });

    test('403 without manager access', async () => {
        const { BizAccessError } = await import('@/lib/authDiagnostics');
        (getBizContextForManagers as jest.Mock).mockRejectedValue(new BizAccessError('NO_BIZ_ACCESS'));

        await expectErrorResponse(await getList(), 403, 'forbidden');
    });

    test('the list loader keeps the team when invitations are unavailable', async () => {
        const supabase = client({ staff: { data: [{ id: staffId, full_name: 'A', is_active: true, branch_id: 'b', user_id: null, branches: null }], error: null } });
        const admin = client({ staff: { data: [], error: null } });
        const from = admin.from.getMockImplementation()!;
        admin.from.mockImplementation((table: string) => {
            if (table === 'staff_invitations') throw new Error('connection lost');
            return from(table);
        });
        (createSupabaseAdminClient as jest.Mock).mockReturnValue(admin);
        await expect(loadDashboardStaffList({ supabase: supabase as never, bizId }))
            .resolves.toMatchObject({ ok: true, data: { rows: [{ id: staffId, has_services: null, has_schedule: null }], pendingInvitationStaffIds: [] } });
    });
});

describe('GET /api/dashboard/staff/[id] and /schedule-context', () => {
    const context = { params: Promise.resolve({ id: staffId }) };

    test('a card of another business is 404', async () => {
        const { getServiceClient } = await import('@/lib/supabaseService');
        (getServiceClient as jest.Mock).mockReturnValue(client({}));
        const { readStaffPrivateFields } = await import('@/lib/staffPrivateFields');
        (readStaffPrivateFields as jest.Mock).mockResolvedValue({ data: { id: staffId, biz_id: 'other' }, error: null });
        const supabase = client({ branches: { data: [], error: null } });
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase, bizId, userId: 'u' });

        await expectErrorResponse(await getDetail(createMockRequest(`http://localhost/api/dashboard/staff/${staffId}`), context), 404, 'not_found');
        await expect(loadDashboardStaffDetail({ supabase: supabase as never, bizId, userId: 'u' }, staffId)).resolves.toEqual({ ok: false, reason: 'not_found' });
    });

    test.each([
        ['clients', true, { accepts: true }], ['staff', false, { accepts: false }], ['off', true, null],
    ])('the card of a master, queue «%s», flag %s', async (mode, flag, walkIn) => {
        const { readStaffPrivateFields } = await import('@/lib/staffPrivateFields');
        const { getServiceClient } = await import('@/lib/supabaseService');
        (readStaffPrivateFields as jest.Mock).mockResolvedValue({ data: { id: staffId, biz_id: bizId, full_name: 'A', branch_id: 'b1', is_active: true }, error: null });
        (getServiceClient as jest.Mock).mockReturnValue(client({
            bookings: { data: [], error: null }, businesses: { data: { walk_in_queue_mode: mode }, error: null }, staff: { data: { walk_in_enabled: flag }, error: null },
        }));
        const supabase = client({ branches: { data: [{ id: 'b1', name: 'Центр', is_active: true, city: 'osh' }], error: null } });
        await expect(loadDashboardStaffDetail({ supabase: supabase as never, bizId, userId: 'u' }, staffId)).resolves.toMatchObject({ ok: true, data: { walkIn } });
    });

    test.each([
        ['no account: the link that waits', null, { has_account: false, own: false, account: null, invited: true, link: { created_at: '2026-12-26', expires_at: '2027-01-02' } }],
        ['the card of a master', 'master', { has_account: true, own: false, account: { name: 'Айгуль', contact: 'ai•••@example.kg', administrator: false }, invited: false, link: null }],
        ['the own card of the owner', 'u', { has_account: true, own: true, account: null, invited: false, link: null }],
    ])('«Вход в Kelchi», %s', async (_title, user_id, access) => {
        const { readStaffPrivateFields } = await import('@/lib/staffPrivateFields');
        const { getServiceClient } = await import('@/lib/supabaseService');
        (readStaffPrivateFields as jest.Mock).mockResolvedValue({ data: { id: staffId, biz_id: bizId, full_name: 'A', branch_id: 'b1', is_active: true, user_id }, error: null });
        const admin = client({
            staff_invitations: { data: [{ staff_id: staffId }], error: null },
            staff_invitation_links: { data: [{ staff_id: staffId, created_at: '2026-12-26', expires_at: '2027-01-02' }], error: null },
            service_staff: { data: [], error: null }, staff_schedule_versions: { data: [], error: null },
            profiles: { data: { full_name: 'Айгуль' }, error: null }, branch_admins: { data: [], error: null },
        });
        const getUserById = jest.fn(async () => ({ data: { user: { email: 'aigul@example.kg' } }, error: null }));
        (getServiceClient as jest.Mock).mockReturnValue({ ...admin, auth: { admin: { getUserById } } });
        const supabase = client({ branches: { data: [{ id: 'b1', name: 'Центр', is_active: true, city: 'osh' }], error: null } });
        await expect(loadDashboardStaffDetail({ supabase: supabase as never, bizId, userId: 'u' }, staffId)).resolves.toMatchObject({ ok: true, data: { hasSchedule: false, access } });
        expect(admin.from.mock.calls.some(([table]) => table === 'staff_invitation_links')).toBe(user_id === null);
        // The own account is not looked up: the page says it is the card of whoever looks.
        expect(getUserById.mock.calls).toEqual(user_id === 'master' ? [['master']] : []);
    });

    // `explicitScheduling` and `legacy` stay in the answer: installed apps choose their editor by them.
    test('the schedule context has the active branches and tells installed apps to use the current editor', async () => {
        const supabase = client({
            staff: { data: { id: staffId, full_name: 'A', branch_id: 'b1', biz_id: bizId }, error: null },
            branches: { data: [{ id: 'b1', name: 'Центр', is_active: true }, { id: 'b2', name: 'Старый', is_active: false }], error: null },
        });
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase, bizId, userId: 'u', business: { name: 'Low Fade', city: null } });

        const data = await expectSuccessResponse(await getScheduleContext(createMockRequest(`http://localhost/api/dashboard/staff/${staffId}/schedule-context`), context), 200);

        expect(data).toMatchObject({
            staff: { id: staffId, full_name: 'A', branch_id: 'b1' },
            branches: [{ id: 'b1', name: 'Центр' }],
            explicitScheduling: true,
            legacy: null,
            business: { name: 'Low Fade' },
        });
    });

    test('the schedule context of a staff member of another business is 404', async () => {
        const supabase = client({ staff: { data: { id: staffId, full_name: 'A', branch_id: 'b1', biz_id: 'other' }, error: null } });
        await expect(loadDashboardStaffScheduleContext({ supabase: supabase as never, bizId, userId: 'u' }, staffId))
            .resolves.toEqual({ ok: false, reason: 'not_found' });
    });
});
