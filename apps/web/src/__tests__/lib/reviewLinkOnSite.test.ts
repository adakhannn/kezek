import { createReviewLinkOnSite } from '@/lib/reviewRequests/reviewLinkOnSite';

const mockAccess = jest.fn();
jest.mock('@/lib/businessManagerAccess', () => ({ managerAccessToBusiness: (...args: unknown[]) => mockAccess(...args) }));
jest.mock('@/lib/env', () => ({ getSiteOrigin: () => 'https://kelchi.kg' }));

const BOOKING = 'b1';
function admin(booking: Record<string, unknown> | null, review: unknown = null, rpcError: unknown = null) {
    const rpc = jest.fn(async (name: string, _args: { p_token_hash: string }) => (name === 'visit_can_be_reviewed'
        ? { data: booking?.begun ?? true, error: null } : { data: '2027-01-04T00:00:00Z', error: rpcError }));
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
const begun = { id: BOOKING, biz_id: 'biz', staff: { user_id: 'master' } };

describe('review link for a QR at the visit (audit P28)', () => {
    beforeEach(() => mockAccess.mockReset().mockResolvedValue('none'));

    test('the visit’s master gets a fresh /r/ link; only the hash goes to the database', async () => {
        const { client, rpc } = admin(begun);
        const result = await createReviewLinkOnSite(client, BOOKING, 'master');
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.url).toMatch(/^https:\/\/kelchi\.kg\/r\/[A-Za-z0-9_-]{43}$/);
        const [, args] = rpc.mock.calls[1];
        expect(args.p_token_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(result.url).not.toContain(args.p_token_hash);
    });

    test('the owner may ask too; anyone else may not', async () => {
        mockAccess.mockResolvedValueOnce('manager');
        expect((await createReviewLinkOnSite(admin(begun).client, BOOKING, 'owner')).ok).toBe(true);
        await expect(createReviewLinkOnSite(admin(begun).client, BOOKING, 'stranger')).resolves.toEqual({ ok: false, reason: 'forbidden' });
    });

    test('a visit that has not begun, already reviewed, too many links, no booking', async () => {
        await expect(createReviewLinkOnSite(admin({ ...begun, begun: false }).client, BOOKING, 'master')).resolves.toEqual({ ok: false, reason: 'not_begun' });
        await expect(createReviewLinkOnSite(admin(begun, { id: 'r1' }).client, BOOKING, 'master')).resolves.toEqual({ ok: false, reason: 'reviewed' });
        await expect(createReviewLinkOnSite(admin(begun, null, { message: 'REVIEW_TOKEN_LIMIT' }).client, BOOKING, 'master')).resolves.toEqual({ ok: false, reason: 'limit' });
        await expect(createReviewLinkOnSite(admin(null).client, BOOKING, 'master')).resolves.toEqual({ ok: false, reason: 'not_found' });
    });
});
