/**
 * @jest-environment node
 */
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { createTableMock, type RecordedQuery } from '../api/testHelpers';

import { buildLaunchChecklist, loadLaunchState, staffWithWorkingWeek, type LaunchChecklist } from '@/lib/launchChecklist';

type Input = Parameters<typeof buildLaunchChecklist>[0];

/** A salon where a client can book and everything recommended is done. */
function complete(overrides: Partial<Input> = {}): Input {
    return {
        branches: [{ id: 'b1', name: 'Центр', hasHours: true, contactPhone: null }],
        services: [{ id: 's1', name: 'Стрижка' }],
        staff: [{ id: 'st1', name: 'Айгуль' }],
        serviceStaff: new Map([['s1', new Set(['st1'])]]),
        scheduledStaff: new Set(['st1']),
        businessPhone: '+996555123456',
        ownerReachable: true,
        scheduleModel: 'explicit',
        ...overrides,
    };
}

const stepOf = (checklist: LaunchChecklist, key: string) => checklist.steps.find((s) => s.key === key)!;

describe('buildLaunchChecklist', () => {
    test('all seven steps in order, 1–5 required, 6–7 recommended; everything done is ready', () => {
        const checklist = buildLaunchChecklist(complete());
        expect(checklist.steps.map((s) => [s.key, s.required, s.done])).toEqual([
            ['branch', true, true],
            ['services', true, true],
            ['staff', true, true],
            ['serviceStaff', true, true],
            ['staffSchedule', true, true],
            ['contacts', false, true],
            ['notifications', false, true],
        ]);
        expect(checklist.ready).toBe(true);
        expect(checklist.next).toBeNull();
    });

    test('an empty business: nothing done, the first step leads to a new branch', () => {
        const checklist = buildLaunchChecklist(complete({
            branches: [], services: [], staff: [], serviceStaff: new Map(), scheduledStaff: new Set(),
            businessPhone: null, ownerReachable: false,
        }));
        expect(checklist.steps.every((s) => !s.done)).toBe(true);
        expect(checklist.ready).toBe(false);
        expect(checklist.next).toBe('branch');
        expect(stepOf(checklist, 'branch')).toMatchObject({ href: '/dashboard/branches/new', target: { screen: 'branchNew' } });
        expect(stepOf(checklist, 'services')).toMatchObject({ href: '/dashboard/services/new' });
        expect(stepOf(checklist, 'staff')).toMatchObject({ href: '/dashboard/staff/new' });
        expect(stepOf(checklist, 'contacts')).toMatchObject({ href: '/dashboard/settings' });
        expect(stepOf(checklist, 'notifications')).toMatchObject({ href: '/cabinet/profile' });
    });

    test('1: a branch without hours is not done and links to that branch', () => {
        const checklist = buildLaunchChecklist(complete({
            branches: [
                { id: 'b1', name: 'Центр', hasHours: true, contactPhone: null },
                { id: 'b2', name: 'Юг', hasHours: false, contactPhone: null },
            ],
        }));
        expect(stepOf(checklist, 'branch')).toMatchObject({
            done: false, href: '/dashboard/branches/b2', target: { screen: 'branchHours', id: 'b2', name: 'Юг' },
        });
        expect(checklist.ready).toBe(false);
        expect(checklist.next).toBe('branch');
    });

    test('2 and 3: no active service or staff member', () => {
        expect(stepOf(buildLaunchChecklist(complete({ services: [] })), 'services').done).toBe(false);
        const noStaff = buildLaunchChecklist(complete({ staff: [], scheduledStaff: new Set() }));
        expect(stepOf(noStaff, 'staff').done).toBe(false);
        expect(noStaff.next).toBe('staff');
    });

    test('4: counts the services nobody active performs and links to the first one', () => {
        const checklist = buildLaunchChecklist(complete({
            services: [{ id: 's1', name: 'Стрижка' }, { id: 's2', name: 'Маникюр' }, { id: 's3', name: 'Брови' }],
            // s3 is performed only by a staff member who is not active.
            serviceStaff: new Map([['s1', new Set(['st1'])], ['s3', new Set(['gone'])]]),
        }));
        expect(stepOf(checklist, 'serviceStaff')).toMatchObject({
            done: false, missing: 2, href: '/dashboard/services/s2', target: { screen: 'service', id: 's2' },
        });
        expect(checklist.ready).toBe(false);
        expect(checklist.next).toBe('serviceStaff');
    });

    test('5: counts the staff without a schedule and links to the first one', () => {
        const checklist = buildLaunchChecklist(complete({
            staff: [{ id: 'st1', name: 'Айгуль' }, { id: 'st2', name: 'Бекзат' }],
            scheduledStaff: new Set(['st1']),
        }));
        expect(stepOf(checklist, 'staffSchedule')).toMatchObject({
            done: false, missing: 1, href: '/dashboard/staff/st2/schedule', target: { screen: 'staffSchedule', id: 'st2', name: 'Бекзат' },
        });
        expect(checklist.ready).toBe(false);
    });

    test('«Готово» needs only steps 1–5: contacts and notifications do not block', () => {
        const checklist = buildLaunchChecklist(complete({ businessPhone: null, ownerReachable: false }));
        expect(checklist.ready).toBe(true);
        expect(stepOf(checklist, 'contacts').done).toBe(false);
        expect(stepOf(checklist, 'notifications').done).toBe(false);
        // The next step is then a recommended one.
        expect(checklist.next).toBe('contacts');
    });

    test('6: a branch phone counts as a public phone too', () => {
        const checklist = buildLaunchChecklist(complete({
            businessPhone: '  ',
            branches: [{ id: 'b1', name: 'Центр', hasHours: true, contactPhone: '+996700000000' }],
        }));
        expect(stepOf(checklist, 'contacts').done).toBe(true);
    });
});

const hours = { intervals: [{ start: '10:00', end: '19:00' }], breaks: [] };
const week = (staff: string, from: string, revision: number, works = true) => ({
    staff_id: staff, effective_from: from, revision, days: { 1: works ? hours : { intervals: [], breaks: [] }, 7: { intervals: [], breaks: [] } },
});

describe('staffWithWorkingWeek', () => {
    const today = '2026-11-29';
    const ids = (rows: ReturnType<typeof week>[]) => [...staffWithWorkingWeek(rows, today)].sort();

    test('a week without a single hour is not a schedule', () => {
        expect(ids([week('st1', '2026-11-01', 1, false)])).toEqual([]);
        // The empty week replaced a working one: the working one is no longer in force.
        expect(ids([week('st1', '2026-11-01', 1), week('st1', '2026-11-20', 2, false)])).toEqual([]);
        expect(ids([week('st1', '2026-11-01', 2, false), week('st1', '2026-11-01', 1)])).toEqual([]);
    });

    test('the week in force or a planned one counts', () => {
        expect(ids([week('st1', '2026-11-20', 2), week('st1', '2026-11-01', 1, false)])).toEqual(['st1']);
        expect(ids([week('st1', '2026-11-01', 1, false), week('st1', '2027-02-01', 2)])).toEqual(['st1']);
        // The planned week was emptied later for the same date.
        expect(ids([week('st1', '2027-02-01', 2), week('st1', '2027-02-01', 3, false)])).toEqual([]);
        // The last save wins (20261231340000): an empty week saved later from today overrides the working week planned before.
        expect(ids([week('st1', '2027-02-01', 1), week('st1', '2026-11-29', 2, false)])).toEqual([]);
        // A working week saved later with an earlier start is in force, though an older week starts later.
        expect(ids([week('st1', '2026-11-20', 1, false), week('st1', '2026-11-01', 2)])).toEqual(['st1']);
    });
});

const loadLaunchChecklist = async (...args: Parameters<typeof loadLaunchState>) => (await loadLaunchState(...args))?.checklist ?? null;

describe('loadLaunchState', () => {
    const OLD_FLAG = process.env.SCHEDULE_V2_ENABLED;
    afterEach(() => {
        process.env.SCHEDULE_V2_ENABLED = OLD_FLAG;
    });

    const has = (query: RecordedQuery, method: string, ...args: unknown[]) =>
        query.calls.some(([name, ...rest]) => name === method && args.every((arg, i) => rest[i] === arg));

    function admin(overrides: Record<string, unknown> = {}) {
        return createTableMock({
            branches: { data: [{ id: 'b1', name: 'Центр', contact_phone: null }] },
            // One service of two branches: two rows, one service for the owner.
            services: { data: [{ id: 's1', name_ru: 'Стрижка' }, { id: 's2', name_ru: 'Стрижка' }] },
            staff: { data: [{ id: 'st1', full_name: 'Айгуль' }, { id: 'st2', full_name: 'Бекзат' }] },
            branch_working_hours: { data: [{ branch_id: 'b1' }] },
            service_staff: { data: [{ service_id: 's1', staff_id: 'st1' }] },
            staff_schedule_versions: { data: [week('st1', '2026-11-01', 1)] },
            staff_schedule_rules: {
                data: [
                    { staff_id: 'st1', kind: 'date', date_on: '2026-11-28', date_to: null },
                    { staff_id: 'st2', kind: 'date', date_on: '2026-12-01', date_to: null },
                ],
            },
            working_hours: { data: [] },
            profiles: { data: [{ telegram_id: 123, telegram_verified: true, notify_telegram: true }] },
            push_tokens: { data: [] },
            ...overrides,
        } as never);
    }

    const business = { owner_id: 'owner-1', contact_phone: '+996555123456', tz: 'Asia/Bishkek' };
    const now = new Date('2026-11-29T06:00:00Z');

    test('explicit model: only a published week (staff_schedule_versions kind week) counts', async () => {
        process.env.SCHEDULE_V2_ENABLED = 'true';
        const client = admin();
        const checklist = await loadLaunchChecklist(client as never, 'biz-1', business, now);

        expect(checklist?.scheduleModel).toBe('explicit');
        expect(stepOf(checklist!, 'staffSchedule')).toMatchObject({ done: false, missing: 1, target: { id: 'st2' } });
        const versions = client.queries.find((q) => q.table === 'staff_schedule_versions')!;
        expect(has(versions, 'eq', 'kind', 'week')).toBe(true);
        expect(has(versions, 'eq', 'biz_id', 'biz-1')).toBe(true);
        expect(client.queries.some((q) => q.table === 'staff_schedule_rules')).toBe(false);
        // Schedules and performers of dismissed masters and hidden services are left out by the join.
        expect(has(versions, 'eq', 'master.is_active', true)).toBe(true);
        const performers = client.queries.find((q) => q.table === 'service_staff')!;
        expect(has(performers, 'eq', 'service.biz_id', 'biz-1')).toBe(true);
        expect(has(performers, 'eq', 'service.active', true)).toBe(true);
        // Telegram is linked: the owner gets new bookings.
        expect(stepOf(checklist!, 'notifications').done).toBe(true);
        // Every read is limited to the business (or the owner's own rows).
        for (const table of ['branches', 'services', 'staff', 'branch_working_hours']) {
            expect(has(client.queries.find((q) => q.table === table)!, 'eq', 'biz_id', 'biz-1')).toBe(true);
        }
    });

    test('legacy model: any current or future rule counts, a past dated rule does not', async () => {
        process.env.SCHEDULE_V2_ENABLED = 'false';
        const checklist = await loadLaunchChecklist(admin() as never, 'biz-1', business, now);

        expect(checklist?.scheduleModel).toBe('legacy');
        // st1 has only yesterday's rule, st2 one in the future.
        expect(stepOf(checklist!, 'staffSchedule')).toMatchObject({ done: false, missing: 1, target: { id: 'st1' } });
    });

    test('legacy model: a weekly rule without an end and old working_hours count', async () => {
        process.env.SCHEDULE_V2_ENABLED = 'false';
        const checklist = await loadLaunchChecklist(admin({
            staff_schedule_rules: { data: [{ staff_id: 'st1', kind: 'weekly', date_on: null, date_to: null }] },
            working_hours: { data: [{ staff_id: 'st2' }] },
        }) as never, 'biz-1', business, now);
        expect(stepOf(checklist!, 'staffSchedule').done).toBe(true);
    });

    test('a push token is enough to receive bookings; an unverified Telegram is not', async () => {
        process.env.SCHEDULE_V2_ENABLED = 'true';
        const unverified = { profiles: { data: [{ telegram_id: 123, telegram_verified: false, notify_telegram: true }] } };
        expect(stepOf((await loadLaunchChecklist(admin(unverified) as never, 'biz-1', business, now))!, 'notifications').done).toBe(false);
        const withPush = { ...unverified, push_tokens: { data: [{ id: 'token-1' }] } };
        const client = admin(withPush);
        expect(stepOf((await loadLaunchChecklist(client as never, 'biz-1', business, now))!, 'notifications').done).toBe(true);
        expect(has(client.queries.find((q) => q.table === 'push_tokens')!, 'eq', 'user_id', 'owner-1')).toBe(true);
    });

    test('gives the sizes of the lists it read, and asks for everything at once (one wait for the home page)', async () => {
        process.env.SCHEDULE_V2_ENABLED = 'true';
        const client = admin();
        const pending = loadLaunchState(client as never, 'biz-1', business, now);
        expect(client.queries.map((q) => q.table).sort()).toEqual([
            'branch_working_hours', 'branches', 'profiles', 'push_tokens', 'service_staff', 'services', 'staff', 'staff_schedule_versions',
        ]);
        expect(await pending).toMatchObject({ staffActive: 2, servicesActive: 1, branchesCount: 1 });
    });

    test('a failed read is null, not an unfinished checklist (FE-08)', async () => {
        process.env.SCHEDULE_V2_ENABLED = 'true';
        expect(await loadLaunchChecklist(admin({ service_staff: { error: { message: 'timeout' } } }) as never, 'biz-1', business, now)).toBeNull();
        expect(await loadLaunchChecklist(admin({ branches: { error: { message: 'timeout' } } }) as never, 'biz-1', business, now)).toBeNull();
    });
});
