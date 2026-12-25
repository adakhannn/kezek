/**
 * @jest-environment node
 */
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logError: jest.fn(), logWarn: jest.fn() }));

import { createTableMock, expectBusinessScoped } from '../api/testHelpers';

import { parseCardSetup, setUpNewCard } from '@/lib/newCardSetup';

const CUT = '11111111-1111-4111-8111-111111111111';
const COLOUR = '22222222-2222-4222-8222-222222222222';
const card = { bizId: 'biz-1', branchId: 'branch-1', staffId: 'staff-1', actorId: 'owner-1' };
const openDay = (day: number) => ({ day_of_week: day, intervals: [{ start: '09:00', end: '20:00' }], breaks: [{ start: '13:00', end: '14:00' }] });
const closedDay = (day: number) => ({ day_of_week: day, intervals: [], breaks: [] });

function admin(overrides: Record<string, unknown> = {}) {
    const client = createTableMock({
        services: { data: [{ id: CUT }, { id: COLOUR }] },
        service_staff: { data: null },
        branch_working_hours: { data: [...[1, 2, 3, 4, 5, 6].map(openDay), closedDay(0)] },
        businesses: { data: { tz: 'Asia/Bishkek' } },
        ...overrides,
    } as never);
    client.rpc.mockResolvedValue({ data: { ok: true }, error: null });
    return client;
}

const written = (client: ReturnType<typeof admin>) => client.queries.find((query) => query.table === 'service_staff')?.calls[0];

describe('parseCardSetup', () => {
    test('nothing asked is nothing to set', () => {
        for (const body of [{}, { service_ids: null, schedule: null }, { service_ids: [] }]) expect(parseCardSetup(body)).toEqual({ services: [], branchHours: false });
    });

    test('services once each, and the hours of the branch', () => {
        expect(parseCardSetup({ service_ids: [CUT, CUT, COLOUR], schedule: 'branch' })).toEqual({ services: [CUT, COLOUR], branchHours: true });
    });

    test('anything else is refused', () => {
        for (const body of [{ service_ids: 'all' }, { service_ids: ['cut'] }, { service_ids: [1] }, { schedule: 'week' }, { schedule: true }]) expect(parseCardSetup(body)).toBeNull();
    });
});

describe('setUpNewCard', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        // 01:00 of the 27th in Bishkek is still the 26th in UTC.
        jest.useFakeTimers().setSystemTime(new Date('2026-12-26T19:00:00Z'));
    });
    afterEach(() => jest.useRealTimers());

    test('the chosen services of the branch and its hours from today of the business', async () => {
        const client = admin();

        expect(await setUpNewCard(client as never, card, { services: [COLOUR, '33333333-3333-4333-8333-333333333333'], branchHours: true })).toEqual({
            services_linked: 1, schedule_initialized: true, schedule_days_created: 6, schedule_error: null,
        });
        // A service of another branch or business is not in the list of the branch, so it is left out.
        expect(written(client)).toEqual(['upsert', [{ service_id: COLOUR, staff_id: 'staff-1', is_active: true }], { onConflict: 'service_id,staff_id' }]);
        expect(client.queries.find((query) => query.table === 'services')?.calls).toEqual(expect.arrayContaining([['eq', 'biz_id', 'biz-1'], ['eq', 'branch_id', 'branch-1']]));
        expectBusinessScoped(client, 'branch_working_hours', 'biz-1');
        expect(client.rpc).toHaveBeenCalledWith('publish_staff_schedule', {
            p_staff: 'staff-1', p_biz: 'biz-1', p_actor: 'owner-1', p_expected_revision: 0, p_kind: 'week', p_from: '2026-12-27', p_branch: 'branch-1',
            // A master's week counts Sunday as 7, the hours of a branch as 0.
            p_days: expect.objectContaining({ 7: { intervals: [], breaks: [] }, 1: { intervals: [{ start: '09:00', end: '20:00' }], breaks: [{ start: '13:00', end: '14:00' }] } }),
        });
    });

    test('«all» takes every service of the branch', async () => {
        const client = admin();
        expect((await setUpNewCard(client as never, card, { services: 'all', branchHours: false })).services_linked).toBe(2);
        expect(client.rpc).not.toHaveBeenCalled();
    });

    test('nothing asked, nothing read or written', async () => {
        const client = admin();
        expect(await setUpNewCard(client as never, card, { services: [], branchHours: false })).toMatchObject({ services_linked: 0, schedule_initialized: false, schedule_error: null });
        expect(client.queries).toEqual([]);
    });

    test('a branch without hours gives no week and says so', async () => {
        for (const rows of [[], [1, 2, 3, 4, 5, 6, 0].map(closedDay)]) {
            const client = admin({ branch_working_hours: { data: rows } });
            expect(await setUpNewCard(client as never, card, { services: 'all', branchHours: true })).toEqual({
                services_linked: 2, schedule_initialized: false, schedule_days_created: 0, schedule_error: 'branch_hours_missing',
            });
            expect(client.rpc).not.toHaveBeenCalled();
        }
    });

    test('one part that failed does not undo the other, and is told', async () => {
        const services = admin({ service_staff: { error: { message: 'timeout' } } });
        expect(await setUpNewCard(services as never, card, { services: 'all', branchHours: true })).toMatchObject({ services_linked: null, schedule_initialized: true });

        const week = admin();
        week.rpc.mockResolvedValue({ data: { ok: false, error: 'schedule_conflict' }, error: null });
        expect(await setUpNewCard(week as never, card, { services: 'all', branchHours: true })).toEqual({
            services_linked: 2, schedule_initialized: false, schedule_days_created: 0, schedule_error: 'failed',
        });
        week.rpc.mockResolvedValue({ data: null, error: { message: 'timeout' } });
        expect((await setUpNewCard(week as never, card, { services: 'all', branchHours: true })).schedule_error).toBe('failed');

        const reads = admin({ services: { error: { message: 'timeout' } }, branch_working_hours: { error: { message: 'timeout' } } });
        expect(await setUpNewCard(reads as never, card, { services: 'all', branchHours: true })).toMatchObject({ services_linked: null, schedule_error: 'failed' });
    });
});
