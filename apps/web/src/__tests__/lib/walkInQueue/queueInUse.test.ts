jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

import { logError } from '@/lib/log';
import { queueInUse } from '@/lib/walkInQueue/queueInUse';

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

test('the team sees the queue while it is on, and after it was switched off until the last person is called', async () => {
    expect(await queueInUse(admin({ businesses: mode('off'), walk_in_queue_entries: { count: 0 } }), 'b')).toBe(false);
    expect(await queueInUse(admin({ businesses: mode('staff'), walk_in_queue_entries: { count: 0 } }), 'b')).toBe(true);
    expect(await queueInUse(admin({ businesses: mode('off'), walk_in_queue_entries: { count: 1 } }), 'b')).toBe(true);
    expect(logError).not.toHaveBeenCalled();
    expect(await queueInUse(admin({ businesses: mode('off'), walk_in_queue_entries: down }), 'b')).toBe(true);
    expect(logError).toHaveBeenCalledTimes(1);
});
