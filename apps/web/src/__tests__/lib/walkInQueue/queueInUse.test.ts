jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { logError } from '@/lib/log';
import { queueInUse, queueInUseBy } from '@/lib/walkInQueue/queueInUse';

type Settled = { data?: unknown; count?: number | null; error?: unknown };

function admin(tables: Record<string, Settled>) {
    return {
        from: (table: string) => {
            const settled = { data: null, count: null, error: null, ...tables[table] };
            const query: Record<string, unknown> = {};
            for (const method of ['select', 'eq', 'in']) query[method] = () => query;
            query.maybeSingle = async () => settled;
            query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(settled).then(resolve);
            return query;
        },
    } as never;
}
const mode = (value: string) => ({ data: { walk_in_queue_mode: value } });
const down = { error: { code: '57014', message: 'timeout' } };

beforeEach(() => jest.mocked(logError).mockClear());

test('the team sees the queue while it is on, and after it was switched off until the last person is served', async () => {
    expect(await queueInUse(admin({ businesses: mode('off'), walk_in_queue_entries: { count: 0 } }), 'b')).toBe(false);
    expect(await queueInUse(admin({ businesses: mode('staff'), walk_in_queue_entries: { count: 0 } }), 'b')).toBe(true);
    expect(await queueInUse(admin({ businesses: mode('off'), walk_in_queue_entries: { count: 1 } }), 'b')).toBe(true);
    expect(logError).not.toHaveBeenCalled();
    expect(await queueInUse(admin({ businesses: mode('off'), walk_in_queue_entries: down }), 'b')).toBe(true);
    expect(logError).toHaveBeenCalledTimes(1);
});

test('a master out of the queue sees it only while somebody still waits for them', async () => {
    const by = (settings: Settled, card: Settled, tickets: Settled) => queueInUseBy(admin({ businesses: settings, staff: card, walk_in_queue_entries: tickets }), 'b', 's');
    const takes = { data: { walk_in_enabled: true } };
    const byBooking = { data: { walk_in_enabled: false } };
    expect(await by(mode('clients'), takes, { count: 0 })).toBe(true);
    expect(await by(mode('clients'), byBooking, { count: 0 })).toBe(false);
    expect(await by(mode('clients'), byBooking, { count: 2 })).toBe(true);
    expect(await by(mode('off'), takes, { count: 0 })).toBe(false);
    expect(await by(mode('off'), takes, { count: 1 })).toBe(true);
    // A failed read is not «off»: the block that opens reads the board again and shows its own error.
    expect(await by(mode('staff'), down, { count: 0 })).toBe(true);
    expect(await by(mode('off'), takes, down)).toBe(true);
    expect(await by(mode('off'), down, { count: 0 })).toBe(false);
    expect(logError).toHaveBeenCalledTimes(3);
});
