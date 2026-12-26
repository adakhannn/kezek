import { DATABASE_LIMIT_MB, databaseSizeAlert, readDatabaseSizeHealth } from '@/lib/databaseSizeHealth';

const MB = 1024 * 1024;
const largest = [{ table: 'public.bookings', bytes: 30 * MB }, { table: 'cron.job_run_details', bytes: 5 * MB }];
function dependency(data: unknown, error: unknown = null) {
    const abortSignal = jest.fn().mockResolvedValue({ data, error });
    const rpc = jest.fn().mockReturnValue({ abortSignal });
    return { client: { rpc } as unknown as Parameters<typeof readDatabaseSizeHealth>[0], rpc, abortSignal };
}

test('there is room: the size, its share of the plan and the biggest tables, no alert', async () => {
    const dep = dependency({ bytes: 71 * MB, largest });
    const size = await readDatabaseSizeHealth(dep.client);
    expect(dep.rpc.mock.calls).toEqual([['database_size_health']]);
    expect(dep.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(size).toEqual({ ok: true, sizeMb: 71, limitMb: DATABASE_LIMIT_MB, percent: 14,
        largest: [{ table: 'public.bookings', sizeMb: 30 }, { table: 'cron.job_run_details', sizeMb: 5 }] });
    expect(databaseSizeAlert(size)).toBeNull();
});

test.each([
    [0.79, null],
    [0.8, 'warning'],
    [0.94, 'warning'],
    [0.95, 'error'],
    [1.2, 'error'],
])('at %d of the plan the daily check says %s', async (share, type) => {
    const size = await readDatabaseSizeHealth(dependency({ bytes: Math.round(DATABASE_LIMIT_MB * MB * share), largest }).client);
    const alert = databaseSizeAlert(size);
    expect(size.ok).toBe(type === null);
    expect(alert?.type ?? null).toBe(type);
});

test('the alert names the size and what takes it, in words Sentry shows', async () => {
    const size = await readDatabaseSizeHealth(dependency({ bytes: 412 * MB, largest }).client);
    expect(databaseSizeAlert(size)).toEqual({ type: 'warning', message: 'Database size: 412 of 500 MB (82%)',
        details: { sizeMb: 412, limitMb: 500, percent: 82, largest: 'public.bookings 30 MB, cron.job_run_details 5 MB' } });
});

test.each([null, [], {}, { bytes: 0, largest }, { bytes: '71', largest }, { bytes: 71 * MB }, { bytes: 71 * MB, largest: [{ table: 'x' }] }])(
    'an unreadable answer is not a small database: %j', async (data) => {
        await expect(readDatabaseSizeHealth(dependency(data).client)).rejects.toThrow('DATABASE_SIZE_UNAVAILABLE');
    });

test('a failed read is an unavailable check', async () => {
    await expect(readDatabaseSizeHealth(dependency({ bytes: 71 * MB, largest }, { message: 'down' }).client)).rejects.toThrow('DATABASE_SIZE_UNAVAILABLE');
});
