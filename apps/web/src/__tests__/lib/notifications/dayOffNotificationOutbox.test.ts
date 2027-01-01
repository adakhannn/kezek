/**
 * Day-off notification outbox worker (day-off CONTRACT §5): recipients and their own cards, dedupe through
 * sent_user_ids, quiet hours (local 22:00–09:00), the push data shape per event and the Sunday summary.
 */
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn(), removeInvalidPushToken: jest.fn() }));
jest.mock('@/lib/notifications/outboxTransport', () => ({ sendOutboxDelivery: jest.fn() }));
jest.mock('next/server', () => ({ after: jest.fn((fn: () => void) => fn()) }));

import type { DayOffTeamBoard } from '@shared-client/dayOff';

import { logError } from '@/lib/log';
import {
    deliverDayOffNotification,
    enqueueDayOffWeeklySummaries,
    formatDayOffDate,
    formatScheduleRange,
    formatWeekRange,
    isQuietHour,
    nextQuietEnd,
    renderWeeklySummary,
    runDayOffNotificationWorker,
    scheduleDayOffNotifications,
    type DayOffOutboxRow,
} from '@/lib/notifications/dayOffNotificationOutbox';
import { sendOutboxDelivery } from '@/lib/notifications/outboxTransport';
import { ProviderDeliveryError } from '@/lib/notifications/outboxTypes';
import { listPushTokens } from '@/lib/pushTokens';
import { getServiceClient } from '@/lib/supabaseService';

const BIZ = 'biz-1';
const MASTER = 'staff-master';
const COLLEAGUE = 'staff-colleague';

type Tables = Record<string, Array<Record<string, unknown>>>;

/** Table reads filter by eq/in over `tables`; rpc answers by name; updates are recorded. */
function fakeAdmin(tables: Tables, rpcs: Record<string, (args: Record<string, unknown>) => { data: unknown; error: unknown }> = {}) {
    const updates: Array<{ table: string; values: Record<string, unknown>; filters: Record<string, unknown> }> = [];
    const from = jest.fn((table: string) => {
        const filters: Record<string, unknown> = {};
        const ins: Record<string, unknown[]> = {};
        let update: Record<string, unknown> | null = null;
        const rows = () => (tables[table] ?? []).filter((row) =>
            Object.entries(filters).every(([key, value]) => row[key] === value)
            && Object.entries(ins).every(([key, values]) => values.includes(row[key])));
        const chain: Record<string, unknown> = {
            select: jest.fn(() => chain),
            eq: jest.fn((key: string, value: unknown) => { filters[key] = value; return chain; }),
            in: jest.fn((key: string, values: unknown[]) => { ins[key] = values; return chain; }),
            update: jest.fn((values: Record<string, unknown>) => { update = values; return chain; }),
            maybeSingle: jest.fn(async () => ({ data: rows()[0] ?? null, error: null })),
            then: (resolve: (value: unknown) => unknown) => {
                if (update) {
                    updates.push({ table, values: update, filters: { ...filters } });
                    return Promise.resolve({ data: null, error: null }).then(resolve);
                }
                return Promise.resolve({ data: rows(), error: null }).then(resolve);
            },
        };
        return chain;
    });
    const rpc = jest.fn(async (name: string, args: Record<string, unknown>) => rpcs[name]?.(args) ?? { data: null, error: null });
    return { from, rpc, updates };
}

const baseTables = (): Tables => ({
    businesses: [{ id: BIZ, tz: 'Asia/Bishkek' }],
    staff: [
        { id: MASTER, biz_id: BIZ, user_id: 'u-master', full_name: 'Айбек', is_active: true },
        { id: COLLEAGUE, biz_id: BIZ, user_id: 'u-colleague', full_name: 'Азамат', is_active: true },
        { id: 'staff-old', biz_id: BIZ, user_id: 'u-colleague', full_name: 'Азамат', is_active: false },
    ],
    profiles: [
        { id: 'u-master', preferred_locale: 'ky', notify_telegram: true, telegram_verified: true, telegram_id: 777 },
        { id: 'u-colleague', preferred_locale: null, notify_telegram: false, telegram_verified: false, telegram_id: null },
        { id: 'u-owner', preferred_locale: 'en', notify_telegram: false, telegram_verified: false, telegram_id: null },
    ],
});

function row(event: DayOffOutboxRow['event'], payload: Record<string, unknown>, recipients: string[], sent: string[] = []): DayOffOutboxRow {
    return { id: `row-${event}`, biz_id: BIZ, claim_id: 'claim-1', event, payload, recipient_user_ids: recipients, sent_user_ids: sent, lease_token: 'lease-1', attempts: 1 };
}

/** The push payloads sent, by recipient token. */
function pushes() {
    return jest.mocked(sendOutboxDelivery).mock.calls
        .filter(([, delivery]) => delivery.channel === 'push')
        .map(([, delivery]) => delivery.payload as { to: string; title: string; body: string; data: Record<string, unknown> });
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(sendOutboxDelivery).mockResolvedValue('ticket-1');
    jest.mocked(listPushTokens).mockResolvedValue([
        { user_id: 'u-master', token: 'ExponentPushToken[master-aaaaaaaa]' },
        { user_id: 'u-master', token: 'ExponentPushToken[master-aaaaaaaa]' },
        { user_id: 'u-colleague', token: 'ExponentPushToken[colleague-aaaa]' },
        { user_id: 'u-owner', token: 'ExponentPushToken[owner-aaaaaaaaa]' },
    ]);
});

describe('texts', () => {
    test('the day in each language', () => {
        expect(formatDayOffDate('2026-12-18', 'ru')).toBe('пт, 18 декабря');
        expect(formatDayOffDate('2026-12-18', 'ky')).toBe('18-декабрь, жума');
        expect(formatDayOffDate('2026-12-17', 'ky')).toBe('17-декабрь, бейшемби');
        expect(formatDayOffDate('2026-12-18', 'en')).toMatch(/^Fri,? 18 December$/);
    });

    test('the week range, inside one month and across two', () => {
        expect(formatWeekRange('2026-12-14', 'ru')).toBe('14–20 декабря');
        expect(formatWeekRange('2026-12-28', 'ru')).toBe('28 декабря – 3 января');
        expect(formatWeekRange('2026-12-14', 'ky')).toBe('14–20-декабрь');
        expect(formatWeekRange('2026-12-14', 'en')).toBe('14–20 December');
    });

    test('the Sunday summary: picks by day, masters who have not picked, conflicts', () => {
        const occupant = (staffId: string, name: string, kind: 'picked' | 'assigned' | 'fixed') =>
            ({ staffId, name, kind, branchId: null, branchName: null, forced: false });
        const board = {
            weekStart: '2026-12-14', conflicts: [{ date: '2026-12-17', groupKey: 'g', occupants: [] }],
            groups: [{ key: 'g', branches: [], via: [], staffIds: [], days: [
                { date: '2026-12-17', branchClosed: false, conflict: false, occupants: [occupant('a', 'Азамат', 'picked'), occupant('f', 'Фикс', 'fixed')] },
                { date: '2026-12-14', branchClosed: false, conflict: false, occupants: [occupant('b', 'Айбек', 'assigned')] },
            ] }],
            staff: [
                { staffId: 'c', name: 'Бека', mode: 'pick', modeIsDefault: true, quotaPerWeek: 1, quotaIsDefault: true, used: 0, hasFixedDaysOff: false },
                { staffId: 'a', name: 'Азамат', mode: 'pick', modeIsDefault: true, quotaPerWeek: 1, quotaIsDefault: true, used: 1, hasFixedDaysOff: false },
                { staffId: 'f', name: 'Фикс', mode: 'fixed', modeIsDefault: true, quotaPerWeek: 1, quotaIsDefault: true, used: 0, hasFixedDaysOff: false },
            ],
        } as unknown as DayOffTeamBoard;
        expect(renderWeeklySummary(board, 'ru')).toEqual({
            title: 'Выходные на 14–20 декабря', body: 'пн — Айбек, чт — Азамат. Ещё не выбрали: Бека. Конфликтов: 1.',
        });
        expect(renderWeeklySummary(board, 'ky').body).toBe('дүйшөмбү — Айбек, бейшемби — Азамат. Тандай элек: Бека. Карама-каршылык: 1.');
        const empty = { ...board, groups: [], conflicts: [], staff: [] } as DayOffTeamBoard;
        expect(renderWeeklySummary(empty, 'ru').body).toBe('Никто. Ещё не выбрали: никто. Конфликтов: 0.');
        expect(renderWeeklySummary(empty, 'en').title).toBe('Days off for 14–20 December');
    });
});

describe('quiet hours', () => {
    test('local 22:00–09:00 in the business time zone', () => {
        expect(isQuietHour(new Date('2026-12-09T15:59:00Z'), 'Asia/Bishkek')).toBe(false); // 21:59
        expect(isQuietHour(new Date('2026-12-09T16:00:00Z'), 'Asia/Bishkek')).toBe(true); // 22:00
        expect(isQuietHour(new Date('2026-12-10T02:59:00Z'), 'Asia/Bishkek')).toBe(true); // 08:59
        expect(isQuietHour(new Date('2026-12-10T03:00:00Z'), 'Asia/Bishkek')).toBe(false); // 09:00
    });

    test('the next 09:00 local', () => {
        expect(nextQuietEnd(new Date('2026-12-09T17:00:00Z'), 'Asia/Bishkek').toISOString()).toBe('2026-12-10T03:00:00.000Z');
        expect(nextQuietEnd(new Date('2026-12-09T20:00:00Z'), 'Asia/Bishkek').toISOString()).toBe('2026-12-10T03:00:00.000Z');
    });

    test('a row due at night goes back to 09:00 without sending, its attempt not counted', async () => {
        const night = row('assigned_by_manager', { day: '2026-12-18', staffId: MASTER }, ['u-master']);
        const admin = fakeAdmin(baseTables(), { claim_day_off_notifications: () => ({ data: [night], error: null }) });
        const result = await runDayOffNotificationWorker({ admin: admin as never, now: () => new Date('2026-12-09T17:30:00Z') });
        expect(result).toMatchObject({ claimed: 1, deferred: 1, sent: 0, errors: 0 });
        expect(sendOutboxDelivery).not.toHaveBeenCalled();
        expect(admin.rpc).not.toHaveBeenCalledWith('finish_day_off_notification', expect.anything());
        expect(admin.updates).toEqual([{
            table: 'day_off_notification_outbox',
            values: expect.objectContaining({ status: 'pending', next_attempt_at: '2026-12-10T03:00:00.000Z', lease_token: null, attempts: 0 }),
            filters: { id: night.id, lease_token: 'lease-1', status: 'processing' },
        }]);
    });
});

describe('delivery', () => {
    test('assigned_by_manager: the master, his locale, push data with his card and the day; Telegram too', async () => {
        const admin = fakeAdmin(baseTables());
        const result = await deliverDayOffNotification(admin as never, row('assigned_by_manager', { day: '2026-12-17', staffId: MASTER }, ['u-master']));
        expect(result).toEqual({ outcome: 'sent', sentUserIds: ['u-master'] });
        expect(pushes()).toEqual([{
            to: 'ExponentPushToken[master-aaaaaaaa]', title: 'Сизге дем алыш күн коюлду', body: 'Бизнестин ээси сизге дем алыш күн койду: 17-декабрь, бейшемби.',
            data: { type: 'day_off', event: 'assigned_by_manager', bizId: BIZ, staffId: MASTER, day: '2026-12-17' },
            sound: 'default', priority: 'high', channelId: 'default',
        }]);
        const telegram = jest.mocked(sendOutboxDelivery).mock.calls.find(([, delivery]) => delivery.channel === 'telegram');
        expect(telegram?.[1].payload).toMatchObject({ chat_id: '777', parse_mode: 'HTML' });
    });

    test('day_freed: each colleague gets his own active card, not the releaser\'s', async () => {
        const admin = fakeAdmin(baseTables());
        await deliverDayOffNotification(admin as never, row('day_freed', { day: '2026-12-18', weekStart: '2026-12-14', staffId: MASTER }, ['u-colleague']));
        expect(pushes()).toEqual([expect.objectContaining({
            title: 'Освободился выходной', body: 'пт, 18 декабря. Взять можно до конца воскресенья.',
            data: { type: 'day_off', event: 'day_freed', bizId: BIZ, staffId: COLLEAGUE, day: '2026-12-18' },
        })]);
    });

    test('frozen_week_changed: the master opens his card, a manager the business (no staffId)', async () => {
        const admin = fakeAdmin(baseTables());
        await deliverDayOffNotification(admin as never, row('frozen_week_changed', { day: '2026-12-10', staffId: MASTER, action: 'released' }, ['u-master', 'u-owner']));
        const byToken = Object.fromEntries(pushes().map((push) => [push.to, push]));
        expect(byToken['ExponentPushToken[master-aaaaaaaa]'].data).toEqual({ type: 'day_off', event: 'frozen_week_changed', bizId: BIZ, staffId: MASTER, day: '2026-12-10' });
        expect(byToken['ExponentPushToken[owner-aaaaaaaaa]'].data).toEqual({ type: 'day_off', event: 'frozen_week_changed', bizId: BIZ, day: '2026-12-10' });
        expect(byToken['ExponentPushToken[owner-aaaaaaaaa]'].body).toMatch(/^The owner changed days off in the current week: Айбек — Thu,? 10 December\.$/);
    });

    test('weekly_summary: read the board as a manager, no staffId and no day in the data', async () => {
        const board = {
            enabled: true, settings: { enabled: true, opens_at: '10:00', default_mode: 'pick', default_quota: 1 },
            window: { now: 'n', time_zone: 'Asia/Bishkek', today: 't', current_week_start: 'c', next_week_start: 'x', opens_at: 'o', is_open: true, freezes_at: 'f' },
            week_start: '2026-12-14', frozen: false, groups: [], conflicts: [], staff: [],
        };
        const admin = fakeAdmin(baseTables(), { day_off_team_board: () => ({ data: board, error: null }) });
        const result = await deliverDayOffNotification(admin as never, row('weekly_summary', { weekStart: '2026-12-14' }, ['u-owner']));
        expect(result.outcome).toBe('sent');
        expect(admin.rpc).toHaveBeenCalledWith('day_off_team_board', { p_actor: 'u-owner', p_biz: BIZ, p_week_start: '2026-12-14' });
        expect(pushes()).toEqual([expect.objectContaining({ title: 'Days off for 14–20 December', data: { type: 'day_off', event: 'weekly_summary', bizId: BIZ } })]);
    });

    test('dedupe: a recipient already in sent_user_ids is skipped, a token is used once', async () => {
        const admin = fakeAdmin(baseTables());
        const result = await deliverDayOffNotification(admin as never,
            row('frozen_week_changed', { day: '2026-12-10', staffId: MASTER, action: 'kept' }, ['u-master', 'u-owner', 'u-owner'], ['u-owner']));
        expect(result).toEqual({ outcome: 'sent', sentUserIds: ['u-master'] });
        expect(pushes().map((push) => push.to)).toEqual(['ExponentPushToken[master-aaaaaaaa]']);
        expect(await deliverDayOffNotification(admin as never, row('day_freed', { day: '2026-12-18', staffId: MASTER }, ['u-master'], ['u-master'])))
            .toEqual({ outcome: 'sent', sentUserIds: [] });
    });

    test('a provider that is down is a retry; recipients already delivered are kept', async () => {
        jest.mocked(sendOutboxDelivery).mockImplementation(async (_id, delivery) => {
            if (String(delivery.payload.to ?? '').includes('owner')) throw new ProviderDeliveryError('provider_outcome_unknown', 'retry');
            return 'ok';
        });
        const admin = fakeAdmin(baseTables());
        const result = await deliverDayOffNotification(admin as never, row('frozen_week_changed', { day: '2026-12-10', staffId: MASTER }, ['u-master', 'u-owner']));
        expect(result).toEqual({ outcome: 'retry', sentUserIds: ['u-master'], error: 'provider_unavailable' });
    });

    test('nobody with a channel is skipped; refused for good is failed', async () => {
        jest.mocked(listPushTokens).mockResolvedValue([]);
        const admin = fakeAdmin(baseTables());
        expect((await deliverDayOffNotification(admin as never, row('day_freed', { day: '2026-12-18', staffId: MASTER }, ['u-colleague']))).outcome).toBe('skipped');
        jest.mocked(listPushTokens).mockResolvedValue([{ user_id: 'u-colleague', token: 'ExponentPushToken[colleague-aaaa]' }]);
        jest.mocked(sendOutboxDelivery).mockRejectedValue(new ProviderDeliveryError('push_device_not_registered', 'failed'));
        expect((await deliverDayOffNotification(admin as never, row('day_freed', { day: '2026-12-18', staffId: MASTER }, ['u-colleague']))).outcome).toBe('failed');
    });
});

describe('worker', () => {
    test('claims, sends in the day and finishes each row with its outcome', async () => {
        const due = row('released_by_manager', { day: '2026-12-18', staffId: MASTER }, ['u-master']);
        const admin = fakeAdmin(baseTables(), {
            claim_day_off_notifications: () => ({ data: [due], error: null }),
            finish_day_off_notification: () => ({ data: 'sent', error: null }),
        });
        const result = await runDayOffNotificationWorker({ admin: admin as never, now: () => new Date('2026-12-09T06:00:00Z') });
        expect(result).toEqual({ claimed: 1, sent: 1, skipped: 0, retried: 0, failed: 0, deferred: 0, errors: 0 });
        expect(admin.rpc).toHaveBeenCalledWith('claim_day_off_notifications', { p_limit: 20, p_lease_seconds: 90, p_id: null });
        expect(admin.rpc).toHaveBeenCalledWith('finish_day_off_notification', {
            p_id: due.id, p_lease_token: 'lease-1', p_outcome: 'sent', p_error: null, p_sent_user_ids: ['u-master'],
        });
        expect(pushes()[0].body).toBe('Бизнестин ээси 18-декабрь, жума дем алыш күнүңүздү жокко чыгарды. Ал күнү графигиңиз боюнча иштейсиз.');
    });

    test('a failed row is a Sentry issue', async () => {
        const due = row('released_by_manager', { day: '2026-12-18', staffId: MASTER }, ['u-master']);
        const admin = fakeAdmin(baseTables(), {
            claim_day_off_notifications: () => ({ data: [due], error: null }),
            finish_day_off_notification: () => ({ data: 'failed', error: null }),
        });
        const result = await runDayOffNotificationWorker({ admin: admin as never, now: () => new Date('2026-12-09T06:00:00Z') });
        expect(result.failed).toBe(1);
        expect(logError).toHaveBeenCalledWith('DayOffNotificationOutbox', 'Day-off notification failed for good', expect.objectContaining({ outboxId: due.id }));
    });

    test('the outbox missing in this database is not an error', async () => {
        const admin = fakeAdmin({}, { claim_day_off_notifications: () => ({ data: null, error: { code: 'PGRST202', message: 'x' } }) });
        expect(await runDayOffNotificationWorker({ admin: admin as never })).toMatchObject({ unavailable: true, errors: 0 });
        const broken = fakeAdmin({}, { claim_day_off_notifications: () => ({ data: null, error: { code: 'XX000', message: 'x' } }) });
        expect(await runDayOffNotificationWorker({ admin: broken as never })).toMatchObject({ errors: 1 });
    });

    test('weekly summaries are queued through the RPC', async () => {
        const admin = fakeAdmin({}, { enqueue_day_off_weekly_summaries: () => ({ data: 2, error: null }) });
        expect(await enqueueDayOffWeeklySummaries(admin as never)).toEqual({ queued: 2 });
        expect(admin.rpc).toHaveBeenCalledWith('enqueue_day_off_weekly_summaries', { p_limit: 200 });
        const missing = fakeAdmin({}, { enqueue_day_off_weekly_summaries: () => ({ data: null, error: { code: '42883', message: 'x' } }) });
        expect(await enqueueDayOffWeeklySummaries(missing as never)).toEqual({ queued: 0, unavailable: true });
    });

    test('after a command the worker runs once the response is out', async () => {
        const admin = fakeAdmin({}, { claim_day_off_notifications: () => ({ data: [], error: null }) });
        jest.mocked(getServiceClient).mockReturnValue(admin as never);
        scheduleDayOffNotifications();
        await new Promise((resolve) => setImmediate(resolve));
        expect(admin.rpc).toHaveBeenCalledWith('claim_day_off_notifications', { p_limit: 10, p_lease_seconds: 90, p_id: null });
    });
});

describe('schedule notices (step 9)', () => {
    test('the range: one day, a period, across months, open from a date', () => {
        expect(formatScheduleRange('2026-12-20', '2026-12-20', 'ru')).toBe('20 декабря');
        expect(formatScheduleRange('2026-12-20', '2026-12-25', 'ru')).toBe('20–25 декабря');
        expect(formatScheduleRange('2026-12-30', '2027-01-02', 'en')).not.toContain('{');
        expect(formatScheduleRange('2026-12-20', null, 'ru')).toBe('с 20 декабря');
    });

    test('schedule_changed: the master in his language, push type schedule with his card', async () => {
        const admin = fakeAdmin(baseTables());
        const result = await deliverDayOffNotification(admin as never, row('schedule_changed', { staffId: MASTER, from: '2026-12-20', to: null }, ['u-master']));
        expect(result.outcome).toBe('sent');
        const [push] = pushes();
        expect(push.data).toEqual({ type: 'schedule', event: 'schedule_changed', bizId: BIZ, staffId: MASTER });
        expect(push.title).not.toMatch(/server\.notifications/);
    });

    test('time_off_requested: the owner gets the master\'s name and the dates, no staff card in the data', async () => {
        const admin = fakeAdmin(baseTables());
        await deliverDayOffNotification(admin as never, row('time_off_requested', { requestId: 'req-1', staffId: MASTER, from: '2026-12-20', to: '2026-12-22' }, ['u-owner']));
        const [push] = pushes();
        expect(push.title).toBe('Time off request');
        expect(push.body).toContain('Айбек');
        expect(push.body).toContain('20');
        expect(push.data).toEqual({ type: 'schedule', event: 'time_off_requested', bizId: BIZ, requestId: 'req-1' });
    });

    test('a declined request carries the owner\'s comment', async () => {
        const admin = fakeAdmin(baseTables());
        await deliverDayOffNotification(admin as never, row('time_off_request_declined', { requestId: 'req-1', staffId: MASTER, from: '2026-12-20', to: '2026-12-20', note: 'Много записей' }, ['u-master']));
        const [push] = pushes();
        expect(push.body).toContain('Много записей');
        expect(push.data).toEqual({ type: 'schedule', event: 'time_off_request_declined', bizId: BIZ, staffId: MASTER, requestId: 'req-1' });
    });
});
