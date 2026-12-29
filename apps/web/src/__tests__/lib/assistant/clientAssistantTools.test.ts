/**
 * The tools of the client booking chat (docs/assistant/ASSISTANT.md §v3): only the salon page's public data and the
 * client's own bookings; ids from another salon, hidden masters and non-public services are refused; drafts always
 * belong to the signed-in client of this salon.
 */
import { CLIENT_ASSISTANT_TOOLS, executeClientTool, type ClientToolContext } from '@/lib/assistant/clientAssistantTools';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const BIZ = '00000000-0000-4000-8000-00000000b122';
const BRANCH = '00000000-0000-4000-8000-0000000000b1';
const BRANCH2 = '00000000-0000-4000-8000-0000000000b2';
const SERVICE = '00000000-0000-4000-8000-0000000000c1';
const SERVICE2 = '00000000-0000-4000-8000-0000000000c2';
const OTHER_SERVICE = '00000000-0000-4000-8000-0000000000c9';
const STAFF = '00000000-0000-4000-8000-0000000000d1';
const HIDDEN_STAFF = '00000000-0000-4000-8000-0000000000d9';
const CLIENT = '00000000-0000-4000-8000-0000000000e1';
const DRAFT = '00000000-0000-4000-8000-0000000000f1';

type Log = Array<[string, unknown[]]>;
function query(rows: unknown[], log: Log) {
    const q: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'gte', 'order', 'limit']) q[method] = (...args: unknown[]) => { log.push([method, args]); return q; };
    q.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
    return q;
}

const NOW = Date.parse('2026-12-14T06:00:00Z');
const START = '2026-12-16T06:00:00Z';

function context(overrides: Partial<ClientToolContext> = {}) {
    const dbLog: Log = [];
    const anonLog: Log = [];
    const drafts: unknown[] = [];
    const tables: Record<string, unknown[]> = {
        service_staff: [{ service_id: SERVICE, staff_id: STAFF }],
        services: [{ id: SERVICE, name_ru: 'Стрижка', name_ky: null, name_en: null, duration_min: 60, price_from: 800, price_to: 800, branch_id: BRANCH }],
        staff: [{ id: STAFF, full_name: 'Азамат' }, { id: HIDDEN_STAFF, full_name: 'Скрытый' }],
        bookings: [{ id: 'bk-1', start_at: START, end_at: '2026-12-16T07:00:00Z', status: 'hold', service: { name_ru: 'Стрижка', name_ky: null, name_en: null }, booking_services: [], staff: { full_name: 'Азамат' }, branch: { name: 'Центр' } }],
    };
    const db = {
        rpc: jest.fn(async (name?: string) => {
            const slots = [
                { staff_id: STAFF, branch_id: BRANCH, start_at: START, end_at: '2026-12-16T07:00:00Z' },
                { staff_id: HIDDEN_STAFF, branch_id: BRANCH, start_at: '2026-12-16T08:00:00Z', end_at: '2026-12-16T09:00:00Z' },
            ];
            // Without a master: every start once, with the master who gets the client.
            return { data: name === 'get_free_slots_any_master_v1' ? slots : { slots, next_cursor: null }, error: null };
        }),
        from: (table: string) => { dbLog.push(['from', [table]]); return query(tables[table] ?? [], dbLog); },
    };
    const anon = {
        rpc: jest.fn(),
        from: (table: string) => { anonLog.push(['from', [table]]); return query(tables[table] ?? [], anonLog); },
    };
    const admin = { rpc: jest.fn(async () => ({ data: { id: DRAFT, expires_at: '2026-12-14T06:15:00Z' }, error: null })) };
    const ctx: ClientToolContext = {
        salon: {
            biz: { id: BIZ, slug: 'test-2', name: 'Тестовый бизнес 2', tz: 'Asia/Bishkek' } as ClientToolContext['salon']['biz'],
            branches: [{ id: BRANCH, name: 'Центр', address: 'ул. 1' }, { id: BRANCH2, name: 'Юг', address: 'ул. 2' }] as ClientToolContext['salon']['branches'],
            services: [
                { id: SERVICE, name_ru: 'Стрижка', name_ky: 'Чач кыркуу', name_en: 'Haircut', duration_min: 60, price_from: 800, price_to: 800, branch_id: BRANCH },
                { id: SERVICE2, name_ru: 'Укладка', name_ky: null, name_en: null, duration_min: 30, price_from: 500, price_to: 700, branch_id: BRANCH2 },
            ] as ClientToolContext['salon']['services'],
            staff: [{ id: STAFF, full_name: 'Азамат', branch_id: BRANCH }] as ClientToolContext['salon']['staff'],
        },
        branchHours: {},
        anon: anon as unknown as ClientToolContext['anon'],
        db: db as unknown as ClientToolContext['db'],
        admin: admin as unknown as ClientToolContext['admin'],
        userId: CLIENT,
        locale: 'ru',
        today: '2026-12-14',
        tz: 'Asia/Bishkek',
        drafts: { count: 0 },
        onDraft: (draft) => drafts.push(draft),
        now: () => NOW,
        ...overrides,
    };
    return { ctx, db, anon, admin, dbLog, anonLog, drafts };
}

const parse = (result: { content: string }) => JSON.parse(result.content);

describe('client chat tools', () => {
    test('no tool takes a business, salon or client id', () => {
        const props = CLIENT_ASSISTANT_TOOLS.flatMap((tool) => Object.keys((tool.input_schema as { properties: object }).properties));
        expect(props).not.toEqual(expect.arrayContaining(['biz_id']));
        expect(props.filter((name) => /biz|business|client|user/.test(name))).toEqual([]);
        for (const tool of CLIENT_ASSISTANT_TOOLS) expect(tool.input_schema).toMatchObject({ additionalProperties: false });
    });

    test('extra keys (biz_id) are refused before anything is read', async () => {
        const { ctx, anonLog } = context();
        const result = await executeClientTool(ctx, 'list_services', { biz_id: 'other' });
        expect(result.isError).toBe(true);
        expect(parse(result).error).toBe('invalid_input');
        expect(anonLog).toEqual([]);
    });

    test('list_services: the salon page snapshot, localized, with the masters who perform them', async () => {
        const { ctx, anonLog } = context({ locale: 'ky' });
        const value = parse(await executeClientTool(ctx, 'list_services', {}));
        expect(value.services.map((s: { id: string }) => s.id)).toEqual([SERVICE, SERVICE2]);
        expect(value.services[0]).toMatchObject({ name: 'Чач кыркуу', price_from: 800, masters: ['Азамат'] });
        // service_staff read with the anonymous client, only for the masters the page shows.
        expect(anonLog).toEqual(expect.arrayContaining([['from', ['service_staff']], ['in', ['staff_id', [STAFF]]]]));
    });

    test('list_services of an unknown branch is refused', async () => {
        const { ctx } = context();
        expect(parse(await executeClientTool(ctx, 'list_services', { branch_id: OTHER_SERVICE })).error).toBe('branch_invalid');
    });

    test('find_free_slots: services of another salon are refused; masters hidden from the page are dropped', async () => {
        const { ctx, db } = context();
        const refused = await executeClientTool(ctx, 'find_free_slots', { service_ids: [OTHER_SERVICE], date_from: '2026-12-16', date_to: '2026-12-16' });
        expect(parse(refused).error).toBe('services_invalid');
        expect(db.rpc).not.toHaveBeenCalled();
        const found = parse(await executeClientTool(ctx, 'find_free_slots', { service_ids: [SERVICE], date_from: '2026-12-16', date_to: '2026-12-16' }));
        expect(found.slots).toHaveLength(1);
        expect(found.slots[0].staff.map((s: { id: string }) => s.id)).toEqual([STAFF]);
        expect(db.rpc).toHaveBeenCalledWith('get_free_slots_any_master_v1', { p_biz_id: BIZ, p_branch_id: BRANCH, p_day: '2026-12-16', p_service_ids: [SERVICE] });
        await executeClientTool(ctx, 'find_free_slots', { service_ids: [SERVICE], staff_id: STAFF, date_from: '2026-12-16', date_to: '2026-12-16' });
        expect(db.rpc).toHaveBeenLastCalledWith('get_free_slots_page_v1', expect.objectContaining({ p_biz_id: BIZ, p_branch_id: BRANCH, p_staff_id: STAFF }));
    });

    test('a closed branch: the salon info names the dates, free slots say why a day is empty', async () => {
        const { ctx } = context({ closures: { [BRANCH]: [{ from: '2026-12-17', to: '2026-12-18', note: 'Ремонт' }] } });
        const [first, second] = parse(await executeClientTool(ctx, 'get_salon_info', {})).branches;
        expect(first.closed_dates).toEqual([{ from: '2026-12-17', to: '2026-12-18', reason: 'Ремонт' }]);
        expect(second).not.toHaveProperty('closed_dates');
        const find = async (from: string, to: string) => parse(await executeClientTool(ctx, 'find_free_slots', { service_ids: [SERVICE], date_from: from, date_to: to }));
        expect((await find('2026-12-16', '2026-12-17')).branch_closed_days).toEqual([{ date: '2026-12-17', closed_until: '2026-12-18', reason: 'Ремонт' }]);
        expect(await find('2026-12-16', '2026-12-16')).not.toHaveProperty('branch_closed_days');
    });

    describe('find_free_slots at the time the client named (B-112)', () => {
        /** 16 December, 10:00–20:00 every quarter of an hour, lunch 14:00–15:00, 17:15–18:30 taken. */
        const day = Array.from({ length: 40 }, (_, i) => 10 * 60 + i * 15)
            .filter((at) => !(at >= 14 * 60 && at < 15 * 60) && !(at >= 17 * 60 + 15 && at < 18 * 60 + 30))
            .map((at) => ({ staff_id: STAFF, branch_id: BRANCH, start_at: new Date(Date.UTC(2026, 11, 16, 0, at - 360)).toISOString(), end_at: new Date(Date.UTC(2026, 11, 16, 0, at - 300)).toISOString() }));
        async function find(input: Record<string, unknown>, dates = { date_from: '2026-12-16', date_to: '2026-12-16' }) {
            const starts: string[][] = [];
            const { ctx, db } = context({ onSlots: (found) => starts.push(found) });
            db.rpc.mockImplementation((async (_name: string, args: { p_day: string }) => ({ data: args.p_day === '2026-12-16' ? day : [], error: null })) as never);
            const result = await executeClientTool(ctx, 'find_free_slots', { service_ids: [SERVICE], ...dates, ...input });
            const value = parse(result);
            return { ...value, times: (value.slots ?? []).map((slot: { time: string }) => slot.time.slice(0, 5)), shown: starts[0]?.length };
        }

        test('a whole day: ten starts and the word that there are others', async () => {
            const found = await find({});
            expect(found.times).toEqual(['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '15:00', '15:30']);
            expect(found.has_more).toBe(true);
        });

        test('«после обеда» does not begin at noon, «утром» ends there', async () => {
            const after = await find({ time_from: '13:00' });
            expect(after.times).toEqual(['13:00', '13:30', '15:00', '15:30', '16:00', '16:30', '17:00', '18:30', '19:00', '19:30']);
            expect(after).not.toHaveProperty('has_more');
            const morning = await find({ time_to: '12:00' });
            expect(morning.times).toEqual(['10:00', '10:30', '11:00', '11:30']);
            expect(morning).not.toHaveProperty('nothing_at_asked_time');
            expect((await find({ time_from: '12:00', time_to: '14:00' })).times).toEqual(['12:00', '12:30', '13:00', '13:30']);
        });

        test('an exact time that is free comes alone, whatever way the hour is written', async () => {
            for (const time of ['17:00', '17:00:00']) expect((await find({ time_from: time, time_to: time })).times).toEqual(['17:00']);
            // An end before the beginning means the beginning.
            expect((await find({ time_from: '17:00', time_to: '16:00' })).times).toEqual(['17:00']);
            expect((await find({ time_from: '9:00', time_to: '10:30' })).times).toEqual(['10:00']);
            expect((await find({ time_from: '19:00', time_to: '24:00' })).times).toEqual(['19:00', '19:30']);
        });

        test('a taken time: the nearest starts on both sides, and the model is told so', async () => {
            const found = await find({ time_from: '18:00', time_to: '18:00' });
            expect(found.nothing_at_asked_time).toBe(true);
            expect(found.note).toMatch(/^Nothing is free at the asked time/);
            expect(found.times).toEqual(['16:30', '17:00', '18:30', '19:00']);
            expect(found.shown).toBe(4);
            expect((await find({ time_from: '9:00', time_to: '9:00' })).times).toEqual(['10:00', '10:30', '11:00', '11:30']);
        });

        test('several days: a start at the asked time wins over the nearest of an earlier day; a full day has none', async () => {
            const week = { date_from: '2026-12-15', date_to: '2026-12-17' };
            expect((await find({ time_from: '19:00' }, week)).times).toEqual(['19:00', '19:30']);
            const late = await find({ time_from: '20:00' }, week);
            expect(late.times).toEqual(['17:00', '18:45', '19:15', '19:45']);
            expect(late.nothing_at_asked_time).toBe(true);
            const none = await find({ time_from: '15:00' }, { date_from: '2026-12-17', date_to: '2026-12-17' });
            expect(none.times).toEqual([]);
            expect(none).not.toHaveProperty('nothing_at_asked_time');
        });

        test('words instead of hours are refused by the name of the field', async () => {
            expect(await find({ time_from: 'evening' })).toMatchObject({ error: 'invalid_input', hint: 'Fix and call again: time_from.' });
            expect(await find({ time_to: '25:00' })).toMatchObject({ error: 'invalid_input', hint: 'Fix and call again: time_to.' });
        });
    });

    test('find_free_slots beyond the 60-day horizon is refused', async () => {
        const { ctx } = context();
        expect(parse(await executeClientTool(ctx, 'find_free_slots', { service_ids: [SERVICE], date_from: '2027-03-01', date_to: '2027-03-02' })).error).toBe('range_invalid');
    });

    test('my_bookings: the client\'s own upcoming bookings in this salon only', async () => {
        const { ctx, dbLog } = context();
        const value = parse(await executeClientTool(ctx, 'my_bookings', {}));
        expect(dbLog).toEqual(expect.arrayContaining([
            ['from', ['bookings']], ['eq', ['biz_id', BIZ]], ['eq', ['client_id', CLIENT]], ['in', ['status', ['hold', 'confirmed']]],
        ]));
        expect(value.bookings[0]).toMatchObject({ status: 'pending', time: '12:00–13:00', link: '/booking/bk-1', master: 'Азамат' });
        expect(JSON.stringify(value)).not.toMatch(/phone|client_id/);
    });

    test('propose_booking without a master: the one the database names for that time, a hidden one is refused', async () => {
        const { ctx, db, admin, drafts } = context();
        const answer = (staff: string) => db.rpc.mockResolvedValue({ data: [{ staff_id: staff, branch_id: BRANCH, start_at: START, end_at: '2026-12-16T07:00:00Z' }], error: null } as never);
        answer(STAFF);
        const input = { service_ids: [SERVICE], branch_id: BRANCH, start_at: START };
        expect(parse(await executeClientTool(ctx, 'propose_booking', input)).status).toBe('proposed');
        expect(db.rpc).toHaveBeenLastCalledWith('get_free_slots_any_master_v1', { p_biz_id: BIZ, p_branch_id: BRANCH, p_day: '2026-12-16', p_service_ids: [SERVICE] });
        expect(drafts).toHaveLength(1);
        // Nobody was chosen: on «Записаться» another free master may take the client.
        expect(admin.rpc).toHaveBeenCalledWith('client_assistant_create_booking_draft', expect.objectContaining({ p_payload: expect.objectContaining({ staff_id: STAFF, any_staff: true }) }));
        answer(HIDDEN_STAFF);
        expect(parse(await executeClientTool(ctx, 'propose_booking', input)).error).toBe('slot_unavailable');
    });

    test('propose_booking: a draft for the signed-in client of this salon', async () => {
        const { ctx, admin, drafts } = context();
        const value = parse(await executeClientTool(ctx, 'propose_booking', { service_ids: [SERVICE], staff_id: STAFF, branch_id: BRANCH, start_at: START }));
        expect(value).toMatchObject({ draft_id: DRAFT, status: 'proposed' });
        expect(admin.rpc).toHaveBeenCalledWith('client_assistant_create_booking_draft', expect.objectContaining({
            p_biz: BIZ,
            p_client: CLIENT,
            p_payload: { v: 1, kind: 'client', branch_id: BRANCH, staff_id: STAFF, start_at: START, end_at: '2026-12-16T07:00:00Z', services: [{ service_id: SERVICE, duration_min: 60 }] },
        }));
        expect(drafts).toHaveLength(1);
        expect(drafts[0]).toMatchObject({ summary: { multi_branch: true, staff_name: 'Азамат', price_from: 800, currency: 'som' } });
    });

    test('propose_booking for someone else: the name goes to the draft and the card; a phone is not a name', async () => {
        const { ctx, admin, drafts } = context();
        const input = { service_ids: [SERVICE], staff_id: STAFF, branch_id: BRANCH, start_at: START };
        await executeClientTool(ctx, 'propose_booking', { ...input, visitor_name: '  Айша   апа ' });
        expect(admin.rpc).toHaveBeenCalledWith('client_assistant_create_booking_draft', expect.objectContaining({
            p_payload: expect.objectContaining({ visitor_name: 'Айша апа' }), p_summary: expect.objectContaining({ visitor_name: 'Айша апа' }),
        }));
        expect(drafts[0]).toMatchObject({ summary: { visitor_name: 'Айша апа' } });
        expect(parse(await executeClientTool(ctx, 'propose_booking', { ...input, visitor_name: '+996555000111' })).error).toBe('visitor_name_invalid');
        expect(drafts).toHaveLength(1);
        await executeClientTool(ctx, 'propose_booking', { ...input, visitor_name: '' });
        expect(drafts[1]).not.toHaveProperty('summary.visitor_name');
        // The word instead of a value: the card read «Для: null».
        await executeClientTool(ctx, 'propose_booking', { ...input, visitor_name: 'null' });
        expect(drafts[2]).toHaveProperty('summary');
        expect(drafts[2]).not.toHaveProperty('summary.visitor_name');
    });

    test('the master\'s name is never the visitor\'s: no card «Для: Азамат» at the master Азамат (B-110)', async () => {
        const { ctx, admin, drafts } = context();
        ctx.salon.staff[0].full_name = 'Азамат Королёв';
        const propose = async (visitor_name: string) => parse(await executeClientTool(ctx, 'propose_booking', { service_ids: [SERVICE], branch_id: BRANCH, start_at: START, visitor_name }));
        for (const name of ['Азамат', 'азамат королев', 'Королёв Азамат']) {
            expect(await propose(name)).toMatchObject({ error: 'visitor_is_master', hint: expect.stringContaining('Omit visitor_name') });
        }
        expect(admin.rpc).not.toHaveBeenCalled();
        expect(ctx.drafts.count).toBe(0);
        // A namesake comes: the surname tells them apart.
        expect(await propose('Азамат Исаков')).toMatchObject({ status: 'proposed' });
        expect(drafts).toEqual([expect.objectContaining({ summary: expect.objectContaining({ visitor_name: 'Азамат Исаков' }) })]);
    });

    test('propose_booking refuses a hidden master, another salon\'s service, a taken time and a 4th draft', async () => {
        const { ctx, admin } = context();
        expect(parse(await executeClientTool(ctx, 'propose_booking', { service_ids: [SERVICE], staff_id: HIDDEN_STAFF, branch_id: BRANCH, start_at: START })).error).toBe('staff_invalid');
        expect(parse(await executeClientTool(ctx, 'propose_booking', { service_ids: [OTHER_SERVICE], branch_id: BRANCH, start_at: START })).error).toBe('services_invalid');
        expect(parse(await executeClientTool(ctx, 'propose_booking', { service_ids: [SERVICE], staff_id: STAFF, branch_id: BRANCH, start_at: '2026-12-16T09:00:00Z' })).error).toBe('slot_unavailable');
        expect(parse(await executeClientTool(ctx, 'propose_booking', { service_ids: [SERVICE], branch_id: BRANCH, start_at: '2026-12-14T06:10:00Z' })).error).toBe('slot_unavailable');
        expect(admin.rpc).not.toHaveBeenCalled();
        ctx.drafts.count = 3;
        expect(parse(await executeClientTool(ctx, 'propose_booking', { service_ids: [SERVICE], branch_id: BRANCH, start_at: START })).error).toBe('too_many_drafts');
    });

    test('a draft the salon cannot take (turned off meanwhile) is a tool error, nothing streamed', async () => {
        const { ctx, admin, drafts } = context();
        admin.rpc.mockResolvedValueOnce({ data: null, error: { code: '55000', message: 'CLIENT_ASSISTANT_DISABLED' } } as never);
        const result = await executeClientTool(ctx, 'propose_booking', { service_ids: [SERVICE], staff_id: STAFF, branch_id: BRANCH, start_at: START });
        expect(parse(result).error).toBe('draft_failed');
        expect(drafts).toHaveLength(0);
        expect(ctx.drafts.count).toBe(0);
    });
});

describe('strict-tool habits of the model', () => {
    test('an optional field sent as "" or null is left out; a refusal names the field', async () => {
        const { ctx } = context();
        const found = await executeClientTool(ctx, 'find_free_slots', { service_ids: [SERVICE], staff_id: '', branch_id: null, date_from: '2026-12-16', date_to: '2026-12-16' });
        expect(found.isError).toBe(false);
        const refused = await executeClientTool(ctx, 'propose_booking', { service_ids: [SERVICE], branch_id: 'not-an-id', start_at: START });
        expect(parse(refused)).toMatchObject({ error: 'invalid_input' });
        expect(parse(refused).hint).toContain('branch_id');
        expect(parse(refused).hint).not.toContain('not-an-id');
    });
});
