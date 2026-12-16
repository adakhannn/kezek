/**
 * Supplies notification outbox worker (supplies CONTRACT §5, §8; ARCH_REVIEW B6, I5, I6): recipients, the items_out
 * list filtered by actor and by what is still pending and «Закончилось», the reminders re-checked at send time,
 * quiet hours, push data, plurals in ru/ky/en and the SUPPLIES_ENABLED / missing-migration gates.
 */
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/pushTokens', () => ({ listPushTokens: jest.fn(), removeInvalidPushToken: jest.fn() }));
jest.mock('@/lib/notifications/outboxTransport', () => ({ sendOutboxDelivery: jest.fn() }));
jest.mock('next/server', () => ({ after: jest.fn((fn: () => void) => fn()) }));

import { logError } from '@/lib/log';
import { sendOutboxDelivery } from '@/lib/notifications/outboxTransport';
import {
    deliverSupplyNotification,
    enqueueSupplyReminders,
    formatSupplyDate,
    itemsOutText,
    managersReminderText,
    runSupplyNotificationWorker,
    scheduleSupplyNotifications,
    supplyPluralForm,
    type SupplyOutboxRow,
} from '@/lib/notifications/supplyNotificationOutbox';
import { listPushTokens } from '@/lib/pushTokens';
import { getServiceClient } from '@/lib/supabaseService';

const BIZ = 'biz-1';
const BRANCH = 'branch-1';
const ROUND = 'round-1';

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

const pendingItem = (id: string, name: string, extra: Record<string, unknown> = {}) =>
    ({ id, biz_id: BIZ, branch_id: BRANCH, round_id: ROUND, name, status: 'pending', urgency: 'out', ...extra });

const baseTables = (): Tables => ({
    businesses: [{ id: BIZ, tz: 'Asia/Bishkek' }],
    branches: [{ id: BRANCH, biz_id: BIZ, name: 'Центр', is_active: true }],
    supply_settings: [{ biz_id: BIZ, staff_can_add: true, notify_out: true, notify_reminders: true }],
    supply_rounds: [{ id: ROUND, biz_id: BIZ, status: 'open', planned_date: '2026-12-12' }],
    supply_items: [
        pendingItem('i1', 'Шампунь'), pendingItem('i2', 'Лак'), pendingItem('i3', 'Пенка', { status: 'bought' }),
        pendingItem('i4', 'Фольга', { urgency: 'low' }), pendingItem('i5', 'Мыло', { urgency: 'none' }),
    ],
    staff: [
        { id: 'card-master', biz_id: BIZ, user_id: 'u-master', is_active: true },
        { id: 'card-old', biz_id: BIZ, user_id: 'u-master2', is_active: false },
    ],
    profiles: [
        { id: 'u-owner', preferred_locale: 'ky', notify_telegram: true, telegram_verified: true, telegram_id: 777 },
        { id: 'u-admin', preferred_locale: 'en', notify_telegram: false, telegram_verified: false, telegram_id: null },
        { id: 'u-master', preferred_locale: null, notify_telegram: false, telegram_verified: false, telegram_id: null },
    ],
});

function row(event: SupplyOutboxRow['event'], payload: Record<string, unknown>, recipients: string[], sent: string[] = []): SupplyOutboxRow {
    return {
        id: `row-${event}`, biz_id: BIZ, branch_id: BRANCH, round_id: ROUND, event, payload,
        recipient_user_ids: recipients, sent_user_ids: sent, lease_token: 'lease-1', attempts: 1,
    };
}

function pushes() {
    return jest.mocked(sendOutboxDelivery).mock.calls
        .filter(([, delivery]) => delivery.channel === 'push')
        .map(([, delivery]) => delivery.payload as { to: string; title: string; body: string; data: Record<string, unknown> });
}

beforeEach(() => {
    jest.clearAllMocks();
    process.env.SUPPLIES_ENABLED = 'true';
    jest.mocked(sendOutboxDelivery).mockResolvedValue('ticket-1');
    jest.mocked(listPushTokens).mockResolvedValue([
        { user_id: 'u-owner', token: 'ExponentPushToken[owner-aaaaaaaa]' },
        { user_id: 'u-admin', token: 'ExponentPushToken[admin-aaaaaaaa]' },
        { user_id: 'u-master', token: 'ExponentPushToken[master-aaaaaaa]' },
    ]);
});

afterEach(() => {
    delete process.env.SUPPLIES_ENABLED;
});

describe('texts', () => {
    test('plural forms: Russian one/few/many, English one/many, Kyrgyz invariant', () => {
        expect([1, 2, 5, 11, 21, 22, 25].map((n) => supplyPluralForm('ru', n))).toEqual(['one', 'few', 'many', 'many', 'one', 'few', 'many']);
        expect([1, 2, 5].map((n) => supplyPluralForm('en', n))).toEqual(['one', 'many', 'many']);
        expect([1, 2, 5].map((n) => supplyPluralForm('ky', n))).toEqual(['many', 'many', 'many']);
    });

    test('the managers reminder in each language', () => {
        expect(managersReminderText({ pending: 12, out: 3 }, 'ru')).toBe('12 пунктов, 3 закончились.');
        expect(managersReminderText({ pending: 1, out: 1 }, 'ru')).toBe('1 пункт, 1 закончился.');
        expect(managersReminderText({ pending: 2, out: 0 }, 'ru')).toBe('2 пункта.');
        expect(managersReminderText({ pending: 0, out: 0 }, 'ru')).toBe('Список закупки пока пуст.');
        expect(managersReminderText({ pending: 12, out: 3 }, 'ky')).toBe('12 нерсе, 3 түгөндү.');
        expect(managersReminderText({ pending: 1, out: 1 }, 'en')).toBe('1 item, 1 out of stock.');
        expect(managersReminderText({ pending: 5, out: 0 }, 'en')).toBe('5 items.');
    });

    test('items out: five names, then «и ещё N»', () => {
        expect(itemsOutText(['А', 'Б'], 'ru')).toBe('А, Б');
        expect(itemsOutText(['1', '2', '3', '4', '5', '6', '7'], 'ru')).toBe('1, 2, 3, 4, 5 и ещё 2');
        expect(itemsOutText(['1', '2', '3', '4', '5', '6'], 'ky')).toBe('1, 2, 3, 4, 5 жана дагы 1');
        expect(itemsOutText(['1', '2', '3', '4', '5', '6'], 'en')).toBe('1, 2, 3, 4, 5 and 1 more');
    });

    test('the planned date', () => {
        expect(formatSupplyDate('2026-12-12', 'ru')).toBe('12 декабря');
        expect(formatSupplyDate('2026-12-12', 'ky')).toBe('12-декабрь');
        expect(formatSupplyDate('2026-12-12', 'en')).toBe('12 December');
    });
});

describe('items_out', () => {
    test('each recipient gets the items other people marked, still pending and «Закончилось»', async () => {
        const admin = fakeAdmin(baseTables());
        const outbox = row('items_out', { items: [
            { item_id: 'i1', actor: 'u-master' }, { item_id: 'i2', actor: 'u-owner' }, { item_id: 'i3', actor: 'u-master' },
            { item_id: 'i4', actor: 'u-master' }, { item_id: 'gone', actor: 'u-master' },
        ] }, ['u-owner', 'u-admin']);
        const result = await deliverSupplyNotification(admin, outbox);
        expect(result).toEqual({ outcome: 'sent', sentUserIds: ['u-owner', 'u-admin'] });
        const sent = pushes();
        expect(sent).toHaveLength(2);
        const owner = sent.find((push) => push.to.includes('owner'));
        const adminPush = sent.find((push) => push.to.includes('admin'));
        expect(owner).toMatchObject({ title: 'Түгөндү: Центр', body: 'Шампунь', data: { type: 'supplies', event: 'items_out', bizId: BIZ, branchId: BRANCH } });
        expect(owner?.data).not.toHaveProperty('staffId');
        expect(adminPush).toMatchObject({ title: 'Out of stock: Центр', body: 'Шампунь, Лак' });
        // The owner's Telegram is linked: the same text there.
        const telegram = jest.mocked(sendOutboxDelivery).mock.calls.find(([, delivery]) => delivery.channel === 'telegram');
        expect(telegram?.[1].payload).toMatchObject({ chat_id: '777', text: '<b>Түгөндү: Центр</b>\nШампунь' });
    });

    test('a recipient who marked everything gets nothing; nothing left at all is skipped', async () => {
        const admin = fakeAdmin(baseTables());
        const own = row('items_out', { items: [{ item_id: 'i1', actor: 'u-owner' }] }, ['u-owner']);
        expect(await deliverSupplyNotification(admin, own)).toEqual({ outcome: 'skipped', sentUserIds: ['u-owner'], error: 'no_channel' });
        expect(sendOutboxDelivery).not.toHaveBeenCalled();
        const bought = row('items_out', { items: [{ item_id: 'i3', actor: 'u-master' }] }, ['u-owner']);
        expect(await deliverSupplyNotification(admin, bought)).toEqual({ outcome: 'skipped', sentUserIds: [], error: 'nothing_out' });
    });

    test('notify_out off or an inactive branch at send time: skipped', async () => {
        const tables = baseTables();
        tables.supply_settings[0].notify_out = false;
        const outbox = row('items_out', { items: [{ item_id: 'i1', actor: 'u-master' }] }, ['u-owner']);
        expect((await deliverSupplyNotification(fakeAdmin(tables), outbox)).error).toBe('notify_out_off');
        const inactive = baseTables();
        inactive.branches[0].is_active = false;
        expect((await deliverSupplyNotification(fakeAdmin(inactive), outbox)).error).toBe('branch_inactive');
        expect(sendOutboxDelivery).not.toHaveBeenCalled();
    });

    test('recipients already sent are not sent again', async () => {
        const outbox = row('items_out', { items: [{ item_id: 'i1', actor: 'u-master' }] }, ['u-owner', 'u-admin'], ['u-owner']);
        await deliverSupplyNotification(fakeAdmin(baseTables()), outbox);
        expect(pushes().map((push) => push.to)).toEqual(['ExponentPushToken[admin-aaaaaaaa]']);
    });
});

describe('reminders and overdue (re-checked at send time)', () => {
    test('managers: counts of the round at send time', async () => {
        const outbox = row('reminder_managers', { planned_date: '2026-12-12' }, ['u-admin']);
        expect((await deliverSupplyNotification(fakeAdmin(baseTables()), outbox)).outcome).toBe('sent');
        expect(pushes()[0]).toMatchObject({ title: 'Shopping tomorrow: Центр', body: '4 items, 2 out of stock.', data: { event: 'reminder_managers', branchId: BRANCH } });
    });

    test('masters: their own active card in the push data', async () => {
        const outbox = row('reminder_staff', { planned_date: '2026-12-12' }, ['u-master', 'u-master2']);
        expect(await deliverSupplyNotification(fakeAdmin(baseTables()), outbox)).toEqual({ outcome: 'sent', sentUserIds: ['u-master', 'u-master2'] });
        expect(pushes()).toEqual([expect.objectContaining({
            title: 'Завтра закупка',
            body: 'Завтра закупка в филиале «Центр». Добавьте в список, что закончилось или заканчивается.',
            data: { type: 'supplies', event: 'reminder_staff', bizId: BIZ, branchId: BRANCH, staffId: 'card-master' },
        })]);
    });

    test('overdue with the planned date', async () => {
        const outbox = row('overdue', { planned_date: '2026-12-12' }, ['u-owner']);
        await deliverSupplyNotification(fakeAdmin(baseTables()), outbox);
        expect(pushes()[0]).toMatchObject({
            title: 'Сатып алуу аяктаган жок',
            body: 'Центр: сатып алуу 12-декабрь күнүнө пландалган эле. Аны аяктаңыз же датасын которуңуз.',
        });
    });

    test.each([
        ['the round is done', (t: Tables) => { t.supply_rounds[0].status = 'done'; }, 'round_changed'],
        ['the date moved', (t: Tables) => { t.supply_rounds[0].planned_date = '2026-12-13'; }, 'round_changed'],
        ['the round is gone', (t: Tables) => { t.supply_rounds = []; }, 'round_changed'],
        ['reminders off', (t: Tables) => { t.supply_settings[0].notify_reminders = false; }, 'reminders_off'],
        ['the owner switched «Закупки» off', (t: Tables) => { t.business_sections = [{ biz_id: BIZ, section: 'supplies', is_on: false }]; }, 'section_off'],
        ['the branch is inactive', (t: Tables) => { t.branches[0].is_active = false; }, 'branch_inactive'],
    ])('skipped when %s', async (_name, change, reason) => {
        const tables = baseTables();
        change(tables);
        for (const event of ['reminder_managers', 'reminder_staff', 'overdue'] as const) {
            const result = await deliverSupplyNotification(fakeAdmin(tables), row(event, { planned_date: '2026-12-12' }, ['u-owner']));
            expect(result).toEqual({ outcome: 'skipped', sentUserIds: [], error: reason });
        }
        expect(sendOutboxDelivery).not.toHaveBeenCalled();
    });

    test('masters reminder skipped when staff may not add', async () => {
        const tables = baseTables();
        tables.supply_settings[0].staff_can_add = false;
        expect((await deliverSupplyNotification(fakeAdmin(tables), row('reminder_staff', { planned_date: '2026-12-12' }, ['u-master']))).error).toBe('staff_add_off');
        expect((await deliverSupplyNotification(fakeAdmin(tables), row('reminder_managers', { planned_date: '2026-12-12' }, ['u-admin']))).outcome).toBe('sent');
    });

    test('a provider that is down is a retry; a read failure too', async () => {
        jest.mocked(sendOutboxDelivery).mockRejectedValue(new Error('network'));
        expect((await deliverSupplyNotification(fakeAdmin(baseTables()), row('overdue', { planned_date: '2026-12-12' }, ['u-admin']))).outcome).toBe('retry');
        const broken = fakeAdmin(baseTables());
        broken.from.mockImplementation(() => { throw new Error('boom'); });
        expect((await deliverSupplyNotification(broken, row('overdue', { planned_date: '2026-12-12' }, ['u-admin']))).outcome).toBe('retry');
    });
});

describe('worker', () => {
    const claimRow = (event: SupplyOutboxRow['event'] = 'overdue') => row(event, { planned_date: '2026-12-12' }, ['u-admin']);

    test('claims, sends and finishes with the lease', async () => {
        const admin = fakeAdmin(baseTables(), {
            claim_supply_notifications: () => ({ data: [claimRow()], error: null }),
            finish_supply_notification: () => ({ data: 'sent', error: null }),
        });
        const result = await runSupplyNotificationWorker({ admin, now: () => new Date('2026-12-13T06:00:00Z') });
        expect(result).toMatchObject({ claimed: 1, sent: 1, errors: 0 });
        expect(admin.rpc).toHaveBeenCalledWith('claim_supply_notifications', { p_limit: 20, p_lease_seconds: 90, p_id: null });
        expect(admin.rpc).toHaveBeenCalledWith('finish_supply_notification', {
            p_id: 'row-overdue', p_lease_token: 'lease-1', p_outcome: 'sent', p_error: null, p_sent_user_ids: ['u-admin'],
        });
    });

    test('quiet hours (22:00–09:00 Bishkek): the row is put back to 09:00 without sending', async () => {
        const admin = fakeAdmin(baseTables(), { claim_supply_notifications: () => ({ data: [claimRow('items_out')], error: null }) });
        const result = await runSupplyNotificationWorker({ admin, now: () => new Date('2026-12-12T17:30:00Z') });
        expect(result).toMatchObject({ claimed: 1, deferred: 1, sent: 0 });
        expect(sendOutboxDelivery).not.toHaveBeenCalled();
        expect(admin.updates).toEqual([expect.objectContaining({
            table: 'supply_notification_outbox',
            values: expect.objectContaining({ status: 'pending', next_attempt_at: '2026-12-13T03:00:00.000Z', attempts: 0 }),
            filters: { id: 'row-items_out', lease_token: 'lease-1', status: 'processing' },
        })]);
    });

    test('SUPPLIES_ENABLED off: nothing is claimed, the reminders are not queued, nothing scheduled', async () => {
        delete process.env.SUPPLIES_ENABLED;
        const admin = fakeAdmin(baseTables());
        expect(await runSupplyNotificationWorker({ admin })).toMatchObject({ claimed: 0, unavailable: true });
        expect(await enqueueSupplyReminders(admin)).toEqual({ queued: 0, unavailable: true });
        scheduleSupplyNotifications();
        expect(admin.rpc).not.toHaveBeenCalled();
        expect(getServiceClient).not.toHaveBeenCalled();
    });

    test.each(['PGRST202', '42883', '42P01'])('a database without the migration (%s) is unavailable, not an error', async (code) => {
        const missing = () => ({ data: null, error: { message: 'missing', code } });
        const admin = fakeAdmin(baseTables(), { claim_supply_notifications: missing, enqueue_supply_reminders: missing });
        expect(await runSupplyNotificationWorker({ admin })).toMatchObject({ unavailable: true, errors: 0 });
        expect(await enqueueSupplyReminders(admin)).toEqual({ queued: 0, unavailable: true });
        expect(logError).not.toHaveBeenCalled();
    });

    test('reminders: queued count, other failures logged', async () => {
        expect(await enqueueSupplyReminders(fakeAdmin({}, { enqueue_supply_reminders: () => ({ data: 3, error: null }) }))).toEqual({ queued: 3 });
        const failed = fakeAdmin({}, { enqueue_supply_reminders: () => ({ data: null, error: { message: 'x', code: '55P03' } }) });
        expect(await enqueueSupplyReminders(failed)).toEqual({ queued: 0, error: true });
        expect(logError).toHaveBeenCalledWith('SupplyNotificationOutbox', 'Supply reminders could not be queued', { sqlState: '55P03' });
    });

    test('a row that failed for good is a Sentry issue', async () => {
        jest.mocked(sendOutboxDelivery).mockRejectedValue(new Error('network'));
        const admin = fakeAdmin(baseTables(), {
            claim_supply_notifications: () => ({ data: [claimRow()], error: null }),
            finish_supply_notification: () => ({ data: 'failed', error: null }),
        });
        expect(await runSupplyNotificationWorker({ admin, now: () => new Date('2026-12-13T06:00:00Z') })).toMatchObject({ failed: 1 });
        expect(logError).toHaveBeenCalledWith('SupplyNotificationOutbox', 'Supply notification failed for good', expect.objectContaining({ event: 'overdue' }));
    });

    test('scheduleSupplyNotifications runs the worker after the response', async () => {
        const admin = fakeAdmin(baseTables(), { claim_supply_notifications: () => ({ data: [], error: null }) });
        jest.mocked(getServiceClient).mockReturnValue(admin as never);
        scheduleSupplyNotifications();
        await new Promise((resolve) => setImmediate(resolve));
        expect(admin.rpc).toHaveBeenCalledWith('claim_supply_notifications', { p_limit: 10, p_lease_seconds: 90, p_id: null });
    });
});
