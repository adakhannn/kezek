import type { ReactElement } from 'react';

import { BookingsClientWrapper } from '@/app/dashboard/bookings/BookingsClientWrapper';
import BookingsPage from '@/app/dashboard/bookings/page';

/* B-017: a failed read of the queue settings or tickets must not hide the queue tab as if the queue were off. */
jest.mock('@/app/dashboard/bookings/BookingsClientWrapper', () => ({ BookingsClientWrapper: () => null }));
jest.mock('@/components/LoadFailedNotice', () => ({ LoadFailedNotice: () => null }));
jest.mock('@/app/_components/i18n/server', () => ({ getT: async () => (key: string) => key }));
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(), BizAccessError: class extends Error {} }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { logError } = jest.requireMock('@/lib/log');
const timeout = { code: '57014', message: 'timeout' };
type Settled = { data?: unknown; count?: number; error?: unknown };

function query(result: Settled) {
    const settled = { data: result.data ?? null, count: result.count ?? null, error: result.error ?? null };
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'order']) builder[method] = () => builder;
    builder.maybeSingle = async () => settled;
    builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(settled).then(resolve);
    return builder;
}

async function queueEnabled(settings: Settled, tickets: Settled): Promise<boolean | undefined> {
    jest.requireMock('@/lib/authBiz').getBizContextForManagers.mockResolvedValue({ supabase: { from: () => query({ data: [] }) }, bizId: 'b1', business: { tz: null } });
    jest.requireMock('@/lib/supabaseService').getServiceClient.mockReturnValue({ from: (table: string) => query(table === 'businesses' ? settings : tickets) });
    const element = await BookingsPage({}) as ReactElement<{ queueEnabled?: boolean }>;
    expect(element.type).toBe(BookingsClientWrapper);
    return element.props.queueEnabled;
}

beforeEach(() => logError.mockClear());

test('?new=1 opens the page on «Новая запись»', async () => {
    await queueEnabled({ data: { walk_in_queue_mode: 'off' } }, { count: 0 });
    const opened = async (search?: { new?: string | string[] }) =>
        (await BookingsPage({ searchParams: search && Promise.resolve(search) }) as ReactElement<{ startNew?: boolean }>).props.startNew;
    expect(await opened({ new: '1' })).toBe(true);
    for (const search of [undefined, {}, { new: '0' }, { new: ['1', '1'] }]) expect(await opened(search)).toBe(false);
});

test('off and nobody waiting: no tab', async () => {
    expect(await queueEnabled({ data: { walk_in_queue_mode: 'off' } }, { count: 0 })).toBe(false);
    expect(logError).not.toHaveBeenCalled();
});

test('on, or off with tickets left: the tab', async () => {
    expect(await queueEnabled({ data: { walk_in_queue_mode: 'staff' } }, { count: 0 })).toBe(true);
    expect(await queueEnabled({ data: { walk_in_queue_mode: 'off' } }, { count: 2 })).toBe(true);
});

test('a failed read is not «off»: the tab stays and the failure is logged', async () => {
    expect(await queueEnabled({ error: timeout }, { count: 0 })).toBe(true);
    expect(logError).toHaveBeenCalledWith('WalkInQueueSettings', expect.any(String), expect.objectContaining({ bizId: 'b1' }));
    logError.mockClear();
    expect(await queueEnabled({ data: { walk_in_queue_mode: 'off' } }, { error: timeout })).toBe(true);
    expect(logError).toHaveBeenCalledWith('WalkInQueue', expect.any(String), expect.objectContaining({ bizId: 'b1' }));
});
