import { readPublicBusinessPage } from '@/lib/publicBusinessPageData';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

type Call = { method: string; args: unknown[] };
type Result = { data: unknown; error: unknown };

/** A Supabase stand-in that records each query chain and when it started, relative to the others. */
function fakeSupabase(results: Record<string, Result>, bookable: Result = { data: true, error: null }, hidden: Result = { data: [], error: null }) {
    const queries: Array<{ table: string; calls: Call[]; round: number }> = [];
    let round = 0;
    let pending = 0;
    const settle = (value: Result) =>
        new Promise<Result>((resolve) => {
            pending += 1;
            setTimeout(() => {
                pending -= 1;
                if (pending === 0) round += 1;
                resolve(value);
            }, 0);
        });
    const from = jest.fn((table: string) => {
        const entry = { table, calls: [] as Call[], round };
        queries.push(entry);
        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'order', 'limit']) {
            chain[method] = (...args: unknown[]) => {
                entry.calls.push({ method, args });
                return chain;
            };
        }
        chain.maybeSingle = () => settle(results[table]);
        chain.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
            settle(results[table]).then(resolve, reject);
        return chain;
    });
    const rpc = jest.fn((name: string) => settle(name === 'online_hidden_staff_ids' ? hidden : bookable));
    return { client: { from, rpc } as never, queries, rpc };
}

const BIZ = { id: 'biz-1', slug: 'salon', name: 'Салон' };
const full = (overrides: Partial<Record<string, Result>> = {}) => ({
    businesses: { data: BIZ, error: null },
    branches: { data: [{ id: 'br-1', name: 'Центр', rating_score: 5, directory_links: { instagram: 'https://evil.example/x' } }], error: null },
    services: { data: [{ id: 's-1', name_ru: 'Стрижка', specialty: { slug: 'hair' } }], error: null },
    staff: { data: [{ id: 'st-1', full_name: 'Мастер' }], error: null },
    branch_promotions: { data: [{ id: 'p-1', branch_id: 'br-1', branches: { name: 'Центр' } }], error: null },
    ...overrides,
});

describe('readPublicBusinessPage', () => {
    it('shows the public review rating and the ranking badge, never the internal index (docs/RATINGS_V2.md)', async () => {
        const staff = { data: [{ id: 'st-1', full_name: 'Первый', review_avg: 4.8, review_count: 37 }, { id: 'st-2', full_name: 'Второй', review_avg: null, review_count: 1 }], error: null };
        const fake = fakeSupabase(full({ staff }));
        const badgeRow = { staff_id: 'st-1', place: 2, period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'barber' };
        fake.rpc.mockImplementation((name: string) => Promise.resolve(
            name === 'staff_ranking_badges' ? { data: [badgeRow, { ...badgeRow, staff_id: 'st-2', city: 'tokyo' }], error: null }
                : name === 'online_hidden_staff_ids' ? { data: [], error: null } : { data: true, error: null }));
        const data = await readPublicBusinessPage(fake.client, 'salon');
        expect(fake.rpc).toHaveBeenCalledWith('staff_ranking_badges', { p_staff_ids: ['st-1', 'st-2'] });
        expect(data?.staff).toEqual([
            expect.objectContaining({ id: 'st-1', review_avg: 4.8, review_count: 37, badge: { place: 2, period_kind: 'month', period_start: '2026-11-01', city: 'osh', specialty: 'barber' } }),
            // An unknown city (a newer server) drops the badge instead of showing garbage.
            expect.objectContaining({ id: 'st-2', badge: null }),
        ]);
        const selects = fake.queries.flatMap((q) => q.calls.filter((c) => c.method === 'select').map((c) => String(c.args[0])));
        expect(selects.join(' ')).not.toContain('rating_score');
        expect(selects.filter((s) => s.includes('review_avg,review_count'))).toHaveLength(3);

        // A failed badge read shows the masters without badges.
        fake.rpc.mockImplementation((name: string) => Promise.resolve(
            name === 'staff_ranking_badges' ? { data: null, error: { code: 'XX000' } } : name === 'online_hidden_staff_ids' ? { data: [], error: null } : { data: true, error: null }));
        expect((await readPublicBusinessPage(fake.client, 'salon'))?.staff.map((m) => m.badge)).toEqual([null, null]);
    });

    it('leaves out masters over the plan limit; a failed read of them shows everyone', async () => {
        const staff = { data: [{ id: 'st-1', full_name: 'Первый' }, { id: 'st-2', full_name: 'Последний' }], error: null };
        const hiddenRead = fakeSupabase(full({ staff }), undefined, { data: ['st-2'], error: null });
        const data = await readPublicBusinessPage(hiddenRead.client, 'salon');
        expect(hiddenRead.rpc).toHaveBeenCalledWith('online_hidden_staff_ids', { p_biz: 'biz-1' });
        expect(data?.staff.map((member) => member.id)).toEqual(['st-1']);

        const failed = fakeSupabase(full({ staff }), undefined, { data: null, error: { message: 'boom' } });
        expect((await readPublicBusinessPage(failed.client, 'salon'))?.staff.map((member) => member.id)).toEqual(['st-1', 'st-2']);
    });

    it('brings who does what with the masters, in the same request (B-109)', async () => {
        const staff = {
            data: [
                { id: 'st-1', full_name: 'Первый', service_staff: [{ service_id: 's-1' }, { service_id: 's-2' }] },
                { id: 'st-2', full_name: 'Без услуг', service_staff: [] },
            ],
            error: null,
        };
        const { client, queries } = fakeSupabase(full({ staff }));
        const data = await readPublicBusinessPage(client, 'salon');
        expect(data?.staff.map((member) => [member.id, member.service_ids])).toEqual([['st-1', ['s-1', 's-2']], ['st-2', []]]);
        expect(data?.staff[0]).not.toHaveProperty('service_staff');
        const read = queries.find((q) => q.table === 'staff')!;
        expect(read.calls).toContainEqual({ method: 'eq', args: ['service_staff.is_active', true] });
        expect(queries.some((q) => q.table === 'service_staff')).toBe(false);
    });

    it('reads the business first, then everything else in one parallel round', async () => {
        const { client, queries, rpc } = fakeSupabase(full());

        const data = await readPublicBusinessPage(client, 'salon');

        expect(queries.map((q) => [q.table, q.round])).toEqual([
            ['businesses', 0],
            ['branches', 1],
            ['services', 1],
            ['staff', 1],
            ['branch_promotions', 1],
        ]);
        expect(rpc).toHaveBeenCalledWith('business_is_bookable', { p_biz_id: 'biz-1' });
        expect(data).toMatchObject({ biz: BIZ, bookable: true, services: [{ id: 's-1', specialty: 'hair' }], staff: [{ id: 'st-1' }] });
    });

    it('asks about the chat beside the rest and only when it is wanted (B-128)', async () => {
        const { client, queries } = fakeSupabase(full());
        const entry = { chat: true, guests: true, whatsapp: null, telegram: null };
        const asked: number[] = [];
        const readChat = jest.fn(async () => { asked.push(queries.length); return entry; });
        const data = await readPublicBusinessPage(client, 'salon', readChat);
        expect(readChat).toHaveBeenCalledTimes(1);
        expect(readChat).toHaveBeenCalledWith(expect.objectContaining({ id: 'biz-1', name: 'Салон' }));
        // After the business, before any answer of the others.
        expect(asked).toEqual([5]);
        expect(queries.map((q) => q.round)).toEqual([0, 1, 1, 1, 1]);
        expect(data?.chat).toEqual(entry);

        expect((await readPublicBusinessPage(fakeSupabase(full()).client, 'salon', async () => null))?.chat).toBeNull();
        // The chats read this page as well and do not ask about themselves.
        expect(await readPublicBusinessPage(fakeSupabase(full()).client, 'salon')).not.toHaveProperty('chat');
    });

    it('asks only for approved businesses by slug', async () => {
        const { client, queries } = fakeSupabase(full());
        await readPublicBusinessPage(client, 'salon');

        const business = queries.find((q) => q.table === 'businesses')!;
        expect(business.calls).toContainEqual({ method: 'eq', args: ['slug', 'salon'] });
        expect(business.calls).toContainEqual({ method: 'eq', args: ['is_approved', true] });
    });

    it('reads the salon cover with the business and answers null when there is none', async () => {
        const cover = 'https://db.test/storage/v1/object/public/business-covers/biz-1/1.jpg';
        const withCover = fakeSupabase(full({ businesses: { data: { ...BIZ, cover_url: cover }, error: null } }));
        const page = await readPublicBusinessPage(withCover.client, 'salon');

        const select = withCover.queries.find((q) => q.table === 'businesses')!.calls.find((c) => c.method === 'select')!;
        expect(String(select.args[0]).split(',')).toContain('cover_url');
        expect(page?.biz.cover_url).toBe(cover);
        // A row without the column (an older database) still reads as «no cover».
        expect((await readPublicBusinessPage(fakeSupabase(full()).client, 'salon'))?.biz.cover_url).toBeNull();
    });

    it.each([['clients', true], ['staff', false], ['off', false], [null, false]])('asks about the live queue only where clients may join it: %s', async (mode, walkIn) => {
        const { client } = fakeSupabase(full({ businesses: { data: { ...BIZ, walk_in_queue_mode: mode }, error: null } }));
        const page = await readPublicBusinessPage(client, 'salon');
        expect(page?.biz.walk_in).toBe(walkIn);
        // How the business set its queue up is not for the page.
        expect(page?.biz).not.toHaveProperty('walk_in_queue_mode');
    });

    it('reads promotions of the business with a visible branch, newest first', async () => {
        const { client, queries } = fakeSupabase(full());
        await readPublicBusinessPage(client, 'salon');

        const promotions = queries.find((q) => q.table === 'branch_promotions')!;
        expect(promotions.calls[0]).toEqual({ method: 'select', args: [expect.stringContaining('branches!inner(name)')] });
        expect(promotions.calls).toContainEqual({ method: 'eq', args: ['biz_id', 'biz-1'] });
        expect(promotions.calls).toContainEqual({ method: 'eq', args: ['is_active', true] });
        expect(promotions.calls).toContainEqual({ method: 'order', args: ['created_at', { ascending: false }] });
        expect(promotions.calls).toContainEqual({ method: 'limit', args: [50] });
    });

    it('drops directory links that do not lead to the service they name', async () => {
        const { client } = fakeSupabase(full());
        const data = await readPublicBusinessPage(client, 'salon');

        expect(data?.branches[0].directory_links?.instagram ?? null).toBeNull();
    });

    it('answers null for an unknown or unapproved business without reading more', async () => {
        const { client, queries, rpc } = fakeSupabase(full({ businesses: { data: null, error: null } }));

        expect(await readPublicBusinessPage(client, 'missing')).toBeNull();
        expect(queries.map((q) => q.table)).toEqual(['businesses']);
        expect(rpc).not.toHaveBeenCalled();
    });

    it.each(['businesses', 'branches', 'services', 'staff', 'branch_promotions'])(
        'fails loudly when %s cannot be read instead of showing an empty salon',
        async (table) => {
            const { client } = fakeSupabase(full({ [table]: { data: null, error: { message: 'permission denied' } } }));

            await expect(readPublicBusinessPage(client, 'salon')).rejects.toThrow('Failed to load the public business page');
        },
    );

    it('passes the bookable answer through', async () => {
        const { client } = fakeSupabase(full(), { data: false, error: null });

        expect((await readPublicBusinessPage(client, 'salon'))?.bookable).toBe(false);
    });
});
