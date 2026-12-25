import { fetchDashboardBookingsDay } from '@/lib/dashboardBookingsPage';

const mockRpc = jest.fn();
jest.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: (name: string, args: unknown) => ({ abortSignal: () => mockRpc(name, args) }) } }));

const day = { start: new Date('2026-10-18T18:00:00Z'), end: new Date('2026-10-19T18:00:00Z') };
const page = (from: number, count: number, total: number) => ({ data: { total, rows: Array.from({ length: count }, (_, index) => ({ id: `b-${from + index}`, status: 'confirmed', start_at: '2026-10-19T04:00:00Z', end_at: '2026-10-19T04:30:00Z' })) }, error: null });
const read = () => fetchDashboardBookingsDay('biz-1', day, new AbortController().signal);

beforeEach(() => mockRpc.mockReset());

test('one business day without the cancelled bookings, whole even when it does not fit one page of the database', async () => {
    mockRpc.mockResolvedValueOnce(page(0, 100, 130)).mockResolvedValueOnce(page(100, 30, 130));
    const rows = await read();
    expect(rows.map((row) => row.id)).toEqual(Array.from({ length: 130 }, (_, index) => `b-${index}`));
    expect(mockRpc.mock.calls.map(([name, args]) => [name, args.p_offset])).toEqual([['dashboard_bookings_page', 0], ['dashboard_bookings_page', 100]]);
    expect(mockRpc.mock.calls[0][1]).toEqual({
        p_biz_id: 'biz-1', p_status: 'notCancelled', p_start_from: '2026-10-18T18:00:00.000Z', p_start_before: '2026-10-19T18:00:00.000Z', p_limit: 100, p_offset: 0,
    });
});

test('the price and the wish are read as they are; a database that does not send them, or sends something else, gives none', async () => {
    const answer = page(0, 3, 3);
    Object.assign(answer.data.rows[0], { client_note: 'Длинные волосы', price_from: 700, price_to: 1200 });
    Object.assign(answer.data.rows[1], { client_note: 5, price_from: '700', price_to: null });
    mockRpc.mockResolvedValueOnce(answer);
    expect((await read()).map(({ client_note, price_from, price_to }) => [client_note, price_from, price_to])).toEqual([['Длинные волосы', 700, 1200], [null, null, null], [null, null, null]]);
});

test('a day that fits one page is one read, and a failure of any page is a failure of the day', async () => {
    mockRpc.mockResolvedValueOnce(page(0, 100, 100));
    expect(await read()).toHaveLength(100);
    expect(mockRpc).toHaveBeenCalledTimes(1);

    mockRpc.mockResolvedValueOnce(page(0, 100, 130)).mockResolvedValueOnce({ data: null, error: new Error('timeout') });
    await expect(read()).rejects.toThrow('timeout');
});
