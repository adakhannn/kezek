import {
    listRebookCandidates,
    parseRebookLimit,
    pickRebookCandidates,
    readRebookCatalog,
    rebookBookingPath,
    resolveRebookPreset,
    toRebookVisits,
    type RebookCatalog,
    type RebookVisit,
} from '@/lib/rebookCandidates';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const visit = (over: Partial<RebookVisit> = {}): RebookVisit => ({
    bookingId: 'b1',
    startAt: '2026-11-20T05:00:00Z',
    business: { id: 'biz1', slug: 'salon', name: 'Salon', tz: 'Asia/Bishkek' },
    branch: { id: 'br1', name: 'Center' },
    staff: { id: 'st1', full_name: 'Aida' },
    serviceIds: ['s1', 's2'],
    services: [{ id: 's1', name_ru: 'Стрижка' }, { id: 's2', name_ru: 'Укладка' }],
    ...over,
});

const catalog = (over: Partial<RebookCatalog> = {}): RebookCatalog => ({
    bookableBusinessIds: new Set(['biz1']),
    activeServices: new Map([['s1', 'br1'], ['s2', 'br1']]),
    activeBranchIds: new Set(['br1']),
    bookableStaff: new Map([['st1', 'br1'], ['st2', 'br1']]),
    staffServices: new Set(['s1:st1', 's2:st1', 's1:st2']),
    ...over,
});

const params = (path: string) => new URL(path, 'http://localhost').searchParams;

describe('resolveRebookPreset', () => {
    test('a bookable visit opens the time step with branch, master and every service', () => {
        const preset = resolveRebookPreset(visit(), catalog());
        expect(preset).toMatchObject({ action: 'slots', branchId: 'br1', staffId: 'st1', serviceIds: ['s1', 's2'] });
        const query = params(preset!.webPath);
        expect(preset!.webPath.startsWith('/b/salon/booking?')).toBe(true);
        expect(query.get('step')).toBe('4');
        expect(query.get('staff')).toBe('st1');
        expect(query.getAll('service')).toEqual(['s1', 's2']);
        expect(query.get('rebook')).toBe('1');
        expect(query.has('day')).toBe(false);
    });

    test('a business that takes no online bookings hides the button', () => {
        expect(resolveRebookPreset(visit(), catalog({ bookableBusinessIds: new Set() }))).toBeNull();
    });

    test.each([
        ['dismissed (inactive) master', { bookableStaff: new Map([['st2', 'br1']]) }],
        ['master moved to another branch', { bookableStaff: new Map([['st1', 'br2']]) }],
        ['master no longer does one of the services', { staffServices: new Set(['s1:st1']) }],
    ])('%s → branch and services kept, master to choose', (_name, over) => {
        const preset = resolveRebookPreset(visit(), catalog(over as Partial<RebookCatalog>));
        expect(preset).toMatchObject({ action: 'choose_staff', branchId: 'br1', staffId: null, serviceIds: ['s1', 's2'] });
        const query = params(preset!.webPath);
        expect(query.get('step')).toBe('3');
        expect(query.has('staff')).toBe(false);
        expect(query.getAll('service')).toEqual(['s1', 's2']);
    });

    test('an archived service is dropped; the rest of a complex visit stays', () => {
        const preset = resolveRebookPreset(visit(), catalog({ activeServices: new Map([['s2', 'br1']]) }));
        expect(preset).toMatchObject({ action: 'slots', staffId: 'st1', serviceIds: ['s2'] });
    });

    test('all services archived or the branch closed → the business page', () => {
        expect(resolveRebookPreset(visit(), catalog({ activeServices: new Map() }))).toEqual({
            action: 'business_page', branchId: null, staffId: null, serviceIds: [], webPath: '/b/salon',
        });
        expect(resolveRebookPreset(visit(), catalog({ activeBranchIds: new Set() }))?.action).toBe('business_page');
        // A service now listed in another branch is not the visit's service at this branch.
        expect(resolveRebookPreset(visit(), catalog({ activeServices: new Map([['s1', 'br9'], ['s2', 'br9']]) }))?.action).toBe('business_page');
    });
});

describe('pickRebookCandidates', () => {
    test('keeps the newest of each (business, master, services) combination, skips hidden ones, honours the limit', () => {
        const visits = [
            visit({ bookingId: 'new', startAt: '2026-11-30T05:00:00Z', serviceIds: ['s2', 's1'] }),
            visit({ bookingId: 'same-combo-older' }),
            visit({ bookingId: 'hidden', business: { id: 'biz2', slug: 'closed', name: 'Closed' } }),
            visit({ bookingId: 'other-master', staff: { id: 'st2', full_name: 'Bek' }, serviceIds: ['s1'], services: [{ id: 's1', name_ru: 'Стрижка' }] }),
            visit({ bookingId: 'fourth', serviceIds: ['s1'], services: [{ id: 's1', name_ru: 'Стрижка' }] }),
            visit({ bookingId: 'fifth', serviceIds: ['s2'], services: [{ id: 's2', name_ru: 'Укладка' }] }),
        ];
        const c = catalog();
        const presets = new Map(visits.map((v) => [v.bookingId, resolveRebookPreset(v, c)]));
        const picked = pickRebookCandidates(visits, presets);
        expect(picked.map((p) => p.booking_id)).toEqual(['new', 'other-master', 'fourth']);
        expect(picked[0]).toMatchObject({
            action: 'slots', staff_available: true, last_visit_at: '2026-11-30T05:00:00Z',
            business: { id: 'biz1', slug: 'salon', name: 'Salon', tz: 'Asia/Bishkek' },
            preset: { branch_id: 'br1', staff_id: 'st1', service_ids: ['s2', 's1'] },
        });
        expect(pickRebookCandidates(visits, presets, 1)).toHaveLength(1);
    });

    test('a choose-staff candidate lists only the services still preset; business_page lists the visit services', () => {
        const v = visit();
        const chooseStaff = resolveRebookPreset(v, catalog({ activeServices: new Map([['s1', 'br1']]), bookableStaff: new Map() }));
        expect(pickRebookCandidates([v], new Map([['b1', chooseStaff]]))[0]).toMatchObject({
            action: 'choose_staff', staff_available: false, services: [{ id: 's1' }], staff: { id: 'st1' },
        });
        const page = resolveRebookPreset(v, catalog({ activeServices: new Map() }));
        expect(pickRebookCandidates([v], new Map([['b1', page]]))[0].services.map((s) => s.id)).toEqual(['s1', 's2']);
    });
});

describe('toRebookVisits', () => {
    test('visit services in order_index order, ids kept even when the service row is hidden; legacy single service', () => {
        const [complex, legacy, noBusiness] = toRebookVisits([
            {
                id: 'b1', start_at: 'x',
                booking_services: [
                    { service_id: 's2', order_index: 1, service: { id: 's2', name_ru: 'B' } },
                    { service_id: 's9', order_index: 2, service: null },
                    { service_id: 's1', order_index: 0, service: [{ id: 's1', name_ru: 'A' }] },
                ],
                businesses: [{ id: 'biz1', name: 'Salon', slug: 'salon', tz: null }],
                branches: { id: 'br1', name: 'C' },
                staff: { id: 'st1', full_name: 'Aida' },
            },
            { id: 'b2', start_at: 'y', service_id: 's5', services: { id: 's5', name_ru: 'E' }, businesses: { id: 'biz1', name: 'Salon', slug: 'salon' } },
            { id: 'b3', start_at: 'z', businesses: null },
        ]);
        expect(complex.serviceIds).toEqual(['s1', 's2', 's9']);
        expect(complex.services.map((s) => s.id)).toEqual(['s1', 's2']);
        expect(complex.branch).toEqual({ id: 'br1', name: 'C' });
        expect(legacy.serviceIds).toEqual(['s5']);
        expect(legacy.staff).toBeNull();
        expect(noBusiness).toBeUndefined();
    });
});

type Result = { data: unknown; error: unknown };
function fakeAnon(tables: Record<string, Result>, rpc: Record<string, Result>) {
    const calls: Array<{ table: string; filters: unknown[][] }> = [];
    return {
        calls,
        client: {
            from: (table: string) => {
                const filters: unknown[][] = [];
                calls.push({ table, filters });
                const query = {
                    select: () => query,
                    in: (...args: unknown[]) => { filters.push(['in', ...args]); return query; },
                    eq: (...args: unknown[]) => { filters.push(['eq', ...args]); return query; },
                    then: (resolve: (value: Result) => unknown) => resolve(tables[table]),
                };
                return query;
            },
            rpc: jest.fn(async (name: string) => rpc[name]),
        },
    };
}

describe('readRebookCatalog', () => {
    test('reads only active rows of these ids and leaves hidden masters out', async () => {
        const { client, calls } = fakeAnon({
            services: { data: [{ id: 's1', branch_id: 'br1' }], error: null },
            branches: { data: [{ id: 'br1' }], error: null },
            staff: { data: [{ id: 'st1', branch_id: 'br1' }, { id: 'st2', branch_id: 'br1' }], error: null },
            service_staff: { data: [{ service_id: 's1', staff_id: 'st1' }], error: null },
        }, {
            business_is_bookable: { data: true, error: null },
            online_hidden_staff_ids: { data: ['st2'], error: null },
        });
        const read = await readRebookCatalog(client as never, [visit({ staff: { id: 'st1', full_name: 'A' } }), visit({ bookingId: 'b2', staff: { id: 'st2', full_name: 'B' } })]);
        expect(read.ok).toBe(true);
        if (!read.ok) return;
        // Asked by itself: a place that opens only by its link is in no list and still books its clients again.
        expect(client.rpc).toHaveBeenCalledWith('business_is_bookable', { p_biz_id: 'biz1' });
        expect([...read.catalog.bookableBusinessIds]).toEqual(['biz1']);
        expect([...read.catalog.bookableStaff]).toEqual([['st1', 'br1']]);
        expect(read.catalog.staffServices.has('s1:st1')).toBe(true);
        expect(calls.find((c) => c.table === 'services')?.filters).toContainEqual(['eq', 'active', true]);
        expect(calls.find((c) => c.table === 'staff')?.filters).toContainEqual(['eq', 'is_active', true]);
        expect(calls.find((c) => c.table === 'branches')?.filters).toContainEqual(['eq', 'is_active', true]);
        expect(calls.find((c) => c.table === 'service_staff')?.filters).toContainEqual(['eq', 'is_active', true]);
    });

    test('a failed catalog read is reported as a failure, not as "nothing is bookable"', async () => {
        const { client } = fakeAnon({
            services: { data: null, error: { message: 'boom' } },
            branches: { data: [], error: null }, staff: { data: [], error: null }, service_staff: { data: [], error: null },
        }, { business_is_bookable: { data: true, error: null }, online_hidden_staff_ids: { data: [], error: null } });
        expect((await readRebookCatalog(client as never, [visit()])).ok).toBe(false);
    });
});

describe('listRebookCandidates', () => {
    test('reads only the client\'s own completed visits', async () => {
        const filters: unknown[][] = [];
        const query = {
            select: () => query,
            eq: (...args: unknown[]) => { filters.push(['eq', ...args]); return query; },
            order: () => query,
            limit: async () => ({ data: [], error: null }),
        };
        const result = await listRebookCandidates({ client: { from: () => query } as never, anon: {} as never, userId: 'me' });
        expect(result).toEqual({ ok: true, candidates: [] });
        expect(filters).toEqual([['eq', 'client_id', 'me'], ['eq', 'status', 'paid']]);
    });

    test('a failed visit read is a 500 with a safe message', async () => {
        const query = { select: () => query, eq: () => query, order: () => query, limit: async () => ({ data: null, error: { message: 'relation x', code: 'XX000' } }) };
        const result = await listRebookCandidates({ client: { from: () => query } as never, anon: {} as never, userId: 'me' });
        expect(result).toMatchObject({ ok: false, error: 'internal', status: 500 });
        if (!result.ok) expect(result.message).not.toContain('relation');
    });
});

test('parseRebookLimit and rebookBookingPath encode the slug', () => {
    expect(parseRebookLimit(null)).toBe(3);
    expect(parseRebookLimit('0')).toBe(1);
    expect(parseRebookLimit('2.5')).toBe(3);
    expect(parseRebookLimit('50')).toBe(10);
    expect(rebookBookingPath('a/b', { branchId: 'br', staffId: null, serviceIds: [] }).startsWith('/b/a%2Fb/booking?step=3')).toBe(true);
});
