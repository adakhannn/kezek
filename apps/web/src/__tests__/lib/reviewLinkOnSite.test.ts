import { createReviewLinkOnSite } from '@/lib/reviewRequests/reviewLinkOnSite';

const mockAccess = jest.fn();
jest.mock('@/lib/businessManagerAccess', () => ({ managerAccessToBusiness: (...args: unknown[]) => mockAccess(...args) }));
jest.mock('@/lib/env', () => ({ getSiteOrigin: () => 'https://kezek.vercel.app' }));

const BOOKING = 'b1';
function admin(booking: Record<string, unknown> | null, review: unknown = null, rpcError: unknown = null) {
    const rpc = jest.fn().mockResolvedValue({ data: '2027-01-04T00:00:00Z', error: rpcError });
    return {
        rpc,
        client: {
            from: (table: string) => {
                const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: table === 'bookings' ? booking : review, error: null }) };
                return q;
            },
            rpc,
        } as never,
    };
}
const paid = { id: BOOKING, biz_id: 'biz', status: 'paid', staff: { user_id: 'master' } };

describe('review link for a QR at the visit (audit P28)', () => {
    beforeEach(() => mockAccess.mockReset().mockResolvedValue('none'));

    test('the visit’s master gets a fresh /r/ link; only the hash goes to the database', async () => {
        const { client, rpc } = admin(paid);
        const result = await createReviewLinkOnSite(client, BOOKING, 'master');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.url).toMatch(/^https:\/\/kezek\.vercel\.app\/r\/[A-Za-z0-9_-]{43}$/);
        const [, args] = rpc.mock.calls[0];
        expect(args.p_token_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(result.url).not.toContain(args.p_token_hash);
    });

    test('the owner may ask too; anyone else may not', async () => {
        mockAccess.mockResolvedValueOnce('manager');
        expect((await createReviewLinkOnSite(admin(paid).client, BOOKING, 'owner')).ok).toBe(true);
        await expect(createReviewLinkOnSite(admin(paid).client, BOOKING, 'stranger')).resolves.toEqual({ ok: false, reason: 'forbidden' });
    });

    test('not a visit done, already reviewed, too many links, no booking', async () => {
        await expect(createReviewLinkOnSite(admin({ ...paid, status: 'confirmed' }).client, BOOKING, 'master')).resolves.toEqual({ ok: false, reason: 'not_paid' });
        await expect(createReviewLinkOnSite(admin(paid, { id: 'r1' }).client, BOOKING, 'master')).resolves.toEqual({ ok: false, reason: 'reviewed' });
        await expect(createReviewLinkOnSite(admin(paid, null, { message: 'REVIEW_TOKEN_LIMIT' }).client, BOOKING, 'master')).resolves.toEqual({ ok: false, reason: 'limit' });
        await expect(createReviewLinkOnSite(admin(null).client, BOOKING, 'master')).resolves.toEqual({ ok: false, reason: 'not_found' });
    });
});
