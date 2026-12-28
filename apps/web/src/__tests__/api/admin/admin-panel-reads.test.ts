import {
    readAdminBranchDetail,
    readAdminBusinessBranches,
    readAdminBusinessDetail,
    readAdminBusinessList,
    readAdminHomeSummary,
    readAdminUserStats,
    todayStatusCounts,
} from '@/lib/adminPanelReadService';

/** The reads behind the /admin pages; each page checks the super-admin right before it calls them. */

const BIZ = '11111111-1111-4111-8111-111111111111';
const BRANCH = '22222222-2222-4222-8222-222222222222';

type Result = { data?: unknown; error?: unknown; count?: number | null };

/** A PostgREST-like builder: every chain method returns itself, awaiting it gives `result`. */
function builder(result: Result) {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'order', 'limit', 'gte', 'lt', 'neq']) chain[method] = jest.fn(() => chain);
    chain.maybeSingle = jest.fn(() => Promise.resolve(result));
    chain.returns = jest.fn(() => chain);
    chain.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
    return chain;
}

function adminWith(tables: Record<string, Result | Result[]>) {
    const calls: Record<string, number> = {};
    return {
        from: jest.fn((table: string) => {
            const entry = tables[table] ?? { data: [], error: null };
            const index = calls[table] ?? 0;
            calls[table] = index + 1;
            return builder(Array.isArray(entry) ? entry[Math.min(index, entry.length - 1)] : entry);
        }),
        rpc: jest.fn(),
        auth: { admin: { getUserById: jest.fn() } },
    };
}

test.each([
    ['counted', [{ count: 5, error: null }, { count: 3, error: null }], { total: 5, notStated: 2 }],
    ['not read', [{ count: 5, error: null }, { count: null, error: { message: 'down' } }], null],
])('the business card: cancellations by the salon %s', async (_name, events, want) => {
    const admin = adminWith({ businesses: { data: { id: BIZ, name: 'Салон', owner_id: null }, error: null }, booking_events: events });
    expect(await readAdminBusinessDetail(admin as never, BIZ)).toMatchObject({ ok: true, cancellations: want });
});

test('the list: categories by their names, an unknown one by its slug; counts that could not be read are an error, not 0', async () => {
    const row = { id: BIZ, slug: 'low-fade', name: 'Low Fade', owner_id: null, created_at: null, is_approved: true, in_catalog: false, categories: ['barbershop', 'new-one'], address: null };
    const tables = {
        businesses: { data: [row], error: null },
        branches: { data: [{ biz_id: BIZ }], error: null },
        categories: { data: [{ slug: 'barbershop', name_ru: 'Барбершоп' }], error: null },
    };
    const list = await readAdminBusinessList(adminWith(tables) as never, adminWith(tables) as never);
    expect(list).toMatchObject({ ok: true, items: [{ category_names: ['Барбершоп', 'new-one'], in_catalog: false, branches_count: 1, staff_count: 0 }] });

    const failed = adminWith({ ...tables, staff: { data: null, error: { message: 'down' } } });
    expect(await readAdminBusinessList(adminWith(tables) as never, failed as never)).toMatchObject({ ok: false, error: 'counts' });
});

test('branches: the business and its branches; a missing business and a failed read are told apart', async () => {
    const branches = [{ id: BRANCH, name: 'Центр', address: null, is_active: true, created_at: null }];
    const found = adminWith({ businesses: { data: { id: BIZ, name: 'Low Fade', branch_limit: 2 }, error: null }, branches: { data: branches, error: null } });
    expect(await readAdminBusinessBranches(found as never, BIZ)).toEqual({ ok: true, business: { id: BIZ, name: 'Low Fade', branch_limit: 2 }, branches });

    const missing = adminWith({ businesses: { data: null, error: null } });
    expect(await readAdminBusinessBranches(missing as never, BIZ)).toMatchObject({ ok: false, error: 'not_found' });

    const failed = adminWith({ branches: { data: null, error: { message: 'boom' } } });
    expect(await readAdminBusinessBranches(failed as never, BIZ)).toMatchObject({ ok: false, error: 'load' });
});

test('a branch whose working hours cannot be read is an error, never "closed every day"', async () => {
    const admin = adminWith({
        branches: { data: { id: BRANCH, biz_id: BIZ, name: 'Центр', is_active: 1, lat: null, lon: null, directory_links: null }, error: null },
        businesses: { data: { id: BIZ, name: 'Low Fade' }, error: null },
        branch_working_hours: { data: null, error: { message: 'down' } },
    });
    expect(await readAdminBranchDetail(admin as never, BIZ, BRANCH)).toMatchObject({ ok: false, error: 'load' });
});

test('user stats come from admin_user_stats for the verified actor', async () => {
    const admin = adminWith({});
    admin.rpc.mockResolvedValue({ data: { total: 5, active: 4, blocked: 1, super: 2 }, error: null });
    expect(await readAdminUserStats(admin as never, 'admin-1')).toEqual({ total: 5, active: 4, blocked: 1, super: 2 });
    expect(admin.rpc).toHaveBeenCalledWith('admin_user_stats', { p_actor_id: 'admin-1' });
});

describe('readAdminHomeSummary', () => {
    test('what waits for the administrator: new businesses and owners, never a master; a failed count is reported', async () => {
        const waits = adminWith({ business_registration_applications: { count: 2, error: null }, business_role_applications: { count: 1, error: null } });
        expect((await readAdminHomeSummary(waits as never)).waiting).toEqual({ businessApplications: 2, accessApplications: 1 });
        const tables = waits.from.mock.calls.map(([table]) => table);
        const chain = (table: string) => waits.from.mock.results[tables.indexOf(table)].value as Record<string, jest.Mock>;
        expect(chain('business_registration_applications').in).toHaveBeenCalledWith('status', ['new', 'contacted']);
        expect(chain('business_role_applications').neq).toHaveBeenCalledWith('requested_role', 'staff');

        const failed = await readAdminHomeSummary(adminWith({ business_role_applications: { count: null, error: { message: 'down' } } }) as never);
        expect(failed.waiting.accessApplications).toBe(0);
        expect(failed.failures).toEqual([{ source: 'waiting', waiting: 'accessApplications', message: 'down' }]);
    });

    test('counts, newest businesses and today\'s bookings; a failed count is reported and stays 0', async () => {
        const admin = adminWith({
            businesses: [{ count: 3, error: null }, { data: [{ id: BIZ, name: 'Low Fade', slug: 'low-fade', created_at: '2026-11-25' }], error: null }],
            branches: { count: null, error: { message: 'timeout' } },
            bookings: [{ count: 9, error: null }, {
                data: [{
                    id: 'bk', start_at: 's', end_at: 'e', status: 'hold', client_name: null, client_phone: '+996',
                    services: [{ name_ru: 'Стрижка' }], staff: null, businesses: { id: BIZ, name: 'Low Fade', slug: 'low-fade' }, branches: null,
                }],
                error: null,
            }],
        });
        const summary = await readAdminHomeSummary(admin as never, new Date('2026-11-26T20:00:00Z'));
        expect(summary.waiting).toEqual({ businessApplications: 0, accessApplications: 0 });
        expect(summary.day.label).toBe('2026-11-27');
        expect(summary.counts).toEqual(expect.objectContaining({ businesses: 3, branches: 0, bookings: 9 }));
        expect(summary.failures).toEqual([{ source: 'count', count: 'branches', message: 'timeout' }]);
        expect(summary.latestBusinesses).toHaveLength(1);
        expect(summary.todayBookings).toEqual([{
            id: 'bk', start_at: 's', end_at: 'e', status: 'hold', client: '+996', service: 'Стрижка', staff: '—',
            biz: 'Low Fade', bizId: BIZ, branch: '—',
        }]);
        expect(todayStatusCounts([{ status: 'hold' }, { status: 'canceled' }, { status: 'cancelled' }])).toEqual({ hold: 1, confirmed: 0, cancelled: 2 });
    });
});
