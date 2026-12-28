import { isBusinessBookable, loadBookableAmong, loadBookableBusinessIds } from '@/lib/publicCatalog';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const client = (result: { data: unknown; error: unknown }) => ({ rpc: jest.fn().mockResolvedValue(result) });

describe('publicCatalog', () => {
    it('reads the bookable businesses from the one SQL rule', async () => {
        const supabase = client({ data: ['biz-a', 'biz-b'], error: null });

        expect(await loadBookableBusinessIds(supabase as never)).toEqual({ ok: true, ids: ['biz-a', 'biz-b'] });
        expect(supabase.rpc).toHaveBeenCalledWith('public_bookable_business_ids');
    });

    it('answers an empty list when nobody can be booked yet', async () => {
        expect(await loadBookableBusinessIds(client({ data: null, error: null }) as never)).toEqual({ ok: true, ids: [] });
    });

    it('reports a failed read instead of guessing', async () => {
        const error = { message: 'down' };
        expect(await loadBookableBusinessIds(client({ data: null, error }) as never)).toEqual({ ok: false, error });
    });

    it.each([
        [true, true],
        [false, false],
        [null, false],
    ])('business_is_bookable %p answers %p', async (data, expected) => {
        const supabase = client({ data, error: null });

        expect(await isBusinessBookable(supabase as never, 'biz-1')).toBe(expected);
        expect(supabase.rpc).toHaveBeenCalledWith('business_is_bookable', { p_biz_id: 'biz-1' });
    });

    it('asks about each of the given businesses by itself: a place out of the catalogue answers for its own clients', async () => {
        const answers: Record<string, unknown> = { 'biz-a': true, 'biz-b': false, 'biz-c': null };
        const supabase = { rpc: jest.fn(async (_name: string, args: { p_biz_id: string }) => ({ data: answers[args.p_biz_id], error: null })) };

        expect(await loadBookableAmong(supabase as never, ['biz-a', 'biz-b', 'biz-c'])).toEqual({ ok: true, ids: ['biz-a'] });
        expect(supabase.rpc.mock.calls.map(([name]) => name)).toEqual(['business_is_bookable', 'business_is_bookable', 'business_is_bookable']);
        const error = { message: 'down' };
        expect(await loadBookableAmong(client({ data: null, error }) as never, ['biz-a'])).toEqual({ ok: false, error });
    });

    it('keeps a working page when the check fails', async () => {
        expect(await isBusinessBookable(client({ data: null, error: { message: 'down' } }) as never, 'biz-1')).toBe(true);
    });
});
