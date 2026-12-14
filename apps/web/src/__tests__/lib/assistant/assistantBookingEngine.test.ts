/**
 * «Помощник» v2 booking tools (docs/assistant/ASSISTANT.md §v2): find_clients, list_services, find_free_slots and
 * propose_booking. The business and the person come from the request context only; ids of another business are
 * rejected; nothing reaches the model that holds a phone; a draft is stored only after every check passes again, and a
 * question stores at most 3 drafts, also when the calls run in parallel.
 */
import { clientRef, displayName, inTimeOfDay, localParts, MAX_DRAFTS_PER_QUESTION } from '@/lib/assistant/assistantBookingEngine';
import { ASSISTANT_TOOLS, assistantToolsFor, executeAssistantTool, type ToolContext } from '@/lib/assistant/assistantTools';

jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { logWarn } = jest.requireMock('@/lib/log');

const BIZ = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const BRANCH = '33333333-3333-4333-8333-333333333333';
const BRANCH_OTHER = '44444444-4444-4444-8444-444444444444';
const SVC_CUT = '55555555-5555-4555-8555-555555555551';
const SVC_COLOR = '55555555-5555-4555-8555-555555555552';
const SVC_FOREIGN = '55555555-5555-4555-8555-555555555559';
const AZAMAT = '66666666-6666-4666-8666-666666666661';
const BEKA = '66666666-6666-4666-8666-666666666662';
const FOREIGN_STAFF = '66666666-6666-4666-8666-666666666669';
const ACCOUNT = '77777777-7777-4777-8777-777777777777';
const DRAFT = '88888888-8888-4888-8888-888888888888';

// Monday 14 Dec 2026, 09:00 in Bishkek (UTC+6); Thursday is 17 Dec.
const NOW = Date.parse('2026-12-14T03:00:00Z');
const THU_14 = '2026-12-17T08:00:00Z';
const THU_15 = '2026-12-17T09:00:00Z';
const THU_10 = '2026-12-17T04:00:00Z';

type Row = Record<string, unknown>;
const TABLES: Record<string, Row[]> = {
    services: [
        { id: SVC_CUT, biz_id: BIZ, active: true, name_ru: 'Стрижка', name_ky: 'Чач кырктыруу', name_en: 'Haircut', duration_min: 60, price_from: 800, price_to: 800, branch_id: BRANCH },
        { id: SVC_COLOR, biz_id: BIZ, active: true, name_ru: 'Окрашивание', name_ky: null, name_en: null, duration_min: 90, price_from: 1500, price_to: 2500, branch_id: BRANCH },
        { id: SVC_FOREIGN, biz_id: OTHER, active: true, name_ru: 'Чужая', name_ky: null, name_en: null, duration_min: 30, price_from: 100, price_to: 100, branch_id: BRANCH_OTHER },
    ],
    staff: [
        { id: AZAMAT, biz_id: BIZ, is_active: true, full_name: 'Азамат Уметов' },
        { id: BEKA, biz_id: BIZ, is_active: true, full_name: 'Бека' },
        { id: FOREIGN_STAFF, biz_id: OTHER, is_active: true, full_name: 'Чужой мастер' },
    ],
    branches: [
        { id: BRANCH, biz_id: BIZ, is_active: true, name: 'Центр' },
        { id: BRANCH_OTHER, biz_id: OTHER, is_active: true, name: 'Чужой' },
    ],
};

/** A PostgREST-like builder over TABLES: eq / in filter for real, so a query scoped to BIZ never sees OTHER rows. */
const from = jest.fn((table: string) => ({
    select: () => {
        const filters: Array<(row: Row) => boolean> = [];
        const query = {
            eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return query; },
            in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return query; },
            order() { return query; },
            limit() { return query; },
            then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
                return Promise.resolve({ data: (TABLES[table] ?? []).filter((row) => filters.every((f) => f(row))), error: null }).then(resolve, reject);
            },
        };
        return query;
    },
}));
const adminRpc = jest.fn();
const dbRpc = jest.fn();
let slots: Array<{ staff_id: string; branch_id: string; start_at: string; end_at: string }> = [];
const clientItems = [
    { key: `a:${ACCOUNT}`, kind: 'account', name: 'Айгуль Бекова', phone: '+996555000111', email: 'a@example.com', visits: 7, lastVisitAt: '2026-11-30T09:00:00Z' },
    { key: 'p:+996700000222', kind: 'guest', name: 'Айгуль Садыкова', phone: '+996700000222', email: null, visits: 1, lastVisitAt: '2026-06-01T09:00:00Z' },
    // Matched by the lookup through the e-mail only: never a candidate.
    { key: 'a:99999999-9999-4999-8999-999999999991', kind: 'account', name: 'Бекзат Т.', phone: null, email: 'aigul.fan@example.com', visits: 2, lastVisitAt: null },
];

const drafts: unknown[] = [];
function ctx(over: Partial<ToolContext> = {}): ToolContext {
    return {
        admin: { rpc: adminRpc, from } as unknown as ToolContext['admin'],
        supabase: { rpc: dbRpc } as unknown as ToolContext['supabase'],
        bizId: BIZ,
        userId: 'user-1',
        locale: 'ru',
        planAccess: null,
        today: '2026-12-14',
        booking: { tz: 'Asia/Bishkek', clientRefs: new Map(), drafts: { count: 0 }, onDraft: (d) => drafts.push(d), now: () => NOW },
        ...over,
    };
}
const parse = (content: string) => JSON.parse(content) as Record<string, any>;

beforeEach(() => {
    jest.clearAllMocks();
    drafts.length = 0;
    slots = [
        { staff_id: AZAMAT, branch_id: BRANCH, start_at: THU_10, end_at: '2026-12-17T05:00:00Z' },
        { staff_id: AZAMAT, branch_id: BRANCH, start_at: THU_14, end_at: '2026-12-17T09:00:00Z' },
        { staff_id: BEKA, branch_id: BRANCH, start_at: THU_14, end_at: '2026-12-17T09:00:00Z' },
        { staff_id: AZAMAT, branch_id: BRANCH, start_at: THU_15, end_at: '2026-12-17T10:00:00Z' },
    ];
    dbRpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
        if (name === 'business_clients_page') return { data: { total: clientItems.length, items: clientItems.map((i) => ({ ...i, firstVisitAt: null, noShows: 0, cancellations: 0, spent: 0, activePackages: 0 })) }, error: null };
        if (name === 'get_free_slots_page_v1') {
            const day = args.p_day as string;
            const list = slots.filter((s) => localParts(s.start_at, 'Asia/Bishkek').date === day && (!args.p_staff_id || s.staff_id === args.p_staff_id));
            return { data: { slots: list, next_cursor: null }, error: null };
        }
        return { data: null, error: { message: 'unexpected' } };
    });
    adminRpc.mockImplementation(async (name: string) => {
        if (name === 'assistant_create_booking_draft') return { data: { id: DRAFT, expires_at: '2026-12-14T03:30:00Z' }, error: null };
        return { data: null, error: { message: 'unexpected' } };
    });
});

describe('helpers', () => {
    test('the ref is the opaque v1 ref (md5 of business and key), never the key', () => {
        const ref = clientRef(BIZ, `a:${ACCOUNT}`);
        expect(ref).toMatch(/^c_[0-9a-f]{10}$/);
        expect(ref).not.toContain(ACCOUNT.slice(0, 8));
        expect(clientRef(OTHER, `a:${ACCOUNT}`)).not.toBe(ref);
    });
    test('display name: first name and surname initial; a phone or e-mail as a name is never shown', () => {
        expect(displayName('Айгуль Бекова')).toBe('Айгуль Б.');
        expect(displayName('Айгуль')).toBe('Айгуль');
        expect(displayName('0555 123 456')).toBeNull();
        expect(displayName('Aigul a@b.kg')).toBeNull();
        expect(displayName('  ')).toBeNull();
    });
    test('parts of the day in business time', () => {
        expect(localParts(THU_14, 'Asia/Bishkek')).toEqual({ date: '2026-12-17', time: '14:00', weekday: 'Thu' });
        expect(inTimeOfDay('11:45', 'morning')).toBe(true);
        expect(inTimeOfDay('12:00', 'afternoon')).toBe(true);
        expect(inTimeOfDay('17:00', 'afternoon')).toBe(false);
        expect(inTimeOfDay('17:00', 'evening')).toBe(true);
    });
    test('propose_booking is offered only to a person who may book', () => {
        expect(assistantToolsFor(true).map((t) => t.name)).toContain('propose_booking');
        expect(assistantToolsFor(false).map((t) => t.name)).not.toContain('propose_booking');
        for (const tool of ASSISTANT_TOOLS) {
            expect(tool.strict).toBe(true);
            expect((tool.input_schema as { additionalProperties?: boolean }).additionalProperties).toBe(false);
            expect(Object.keys((tool.input_schema as { properties: object }).properties)).not.toContain('biz_id');
        }
    });
});

describe('scoping', () => {
    test.each([
        ['find_clients', { query: 'Айгуль', biz_id: OTHER }],
        ['list_services', { biz_id: OTHER }],
        ['find_free_slots', { service_ids: [SVC_CUT], date_from: '2026-12-17', date_to: '2026-12-17', biz_id: OTHER }],
        ['propose_booking', { client_ref: 'c_0123456789', service_ids: [SVC_CUT], staff_id: AZAMAT, branch_id: BRANCH, start_at: THU_14, biz_id: OTHER }],
    ])('%s with a made-up biz_id is an input error, nothing is read', async (name, input) => {
        const result = await executeAssistantTool(ctx(), name, input);
        expect(parse(result.content).error).toBe('invalid_input');
        expect(dbRpc).not.toHaveBeenCalled();
        expect(adminRpc).not.toHaveBeenCalled();
        expect(from).not.toHaveBeenCalled();
    });

    test('without the booking state (v1 callers) the booking tools answer an error', async () => {
        const result = await executeAssistantTool(ctx({ booking: undefined }), 'list_services', {});
        expect(parse(result.content).error).toBe('unavailable');
    });

    test('list_services: only this business, prices and branch', async () => {
        const result = parse((await executeAssistantTool(ctx(), 'list_services', {})).content);
        expect(result.services.map((s: { id: string }) => s.id)).toEqual([SVC_CUT, SVC_COLOR]);
        expect(result.services[0]).toEqual({ id: SVC_CUT, name: 'Стрижка', duration_min: 60, price_from: 800, price_to: 800, branch_id: BRANCH });
        const ky = parse((await executeAssistantTool(ctx({ locale: 'ky' }), 'list_services', {})).content);
        expect(ky.services[0].name).toBe('Чач кырктыруу');
    });

    test('find_free_slots: a service of another business is rejected, no slot is read', async () => {
        const result = await executeAssistantTool(ctx(), 'find_free_slots', { service_ids: [SVC_FOREIGN], date_from: '2026-12-17', date_to: '2026-12-17' });
        expect(parse(result.content).error).toBe('services_invalid');
        expect(dbRpc).not.toHaveBeenCalled();
    });

    test('find_free_slots: a master of another business is rejected', async () => {
        const result = await executeAssistantTool(ctx(), 'find_free_slots', { service_ids: [SVC_CUT], staff_id: FOREIGN_STAFF, date_from: '2026-12-17', date_to: '2026-12-17' });
        expect(parse(result.content).error).toBe('staff_invalid');
        expect(dbRpc).not.toHaveBeenCalled();
    });
});

describe('inputs the model sends with strict tools', () => {
    const base = { service_ids: [SVC_CUT], staff_id: AZAMAT, branch_id: BRANCH, start_at: THU_14 };

    test('a new client given only new_client_name, with client_ref "" or null: the draft is stored', async () => {
        for (const empty of ['', null, '  ']) {
            adminRpc.mockClear();
            const result = await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: empty, new_client_name: 'Тест Проверка' });
            expect(result.isError).toBe(false);
            expect(adminRpc.mock.calls[0][1].p_payload.client).toEqual({ kind: 'new', name: 'Тест Проверка' });
        }
    });

    test('optional fields of every tool sent as "" or null are treated as absent', async () => {
        const services = await executeAssistantTool(ctx(), 'list_services', { branch_id: '' });
        expect(services.isError).toBe(false);
        const slots = await executeAssistantTool(ctx(), 'find_free_slots', {
            service_ids: [SVC_CUT], staff_id: null, branch_id: '', time_of_day: null, date_from: '2026-12-17', date_to: '2026-12-17',
        });
        expect(slots.isError).toBe(false);
        expect(dbRpc).toHaveBeenCalledWith('get_free_slots_page_v1', expect.objectContaining({ p_staff_id: null }));
    });

    test('a required field sent empty is still an error, and both client fields empty asks for one of them', async () => {
        const noStaff = await executeAssistantTool(ctx(), 'propose_booking', { ...base, staff_id: '', new_client_name: 'Тест' });
        expect(parse(noStaff.content)).toEqual({ error: 'invalid_input', hint: expect.stringContaining('staff_id: invalid format (uuid)') });
        const neither = await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: '', new_client_name: '' });
        expect(parse(neither.content).error).toBe('client_invalid');
        expect(parse(neither.content).hint).toMatch(/new_client_name \(the client's name/);
    });

    test('propose_booking: client_ref and new_client_name are required in the strict schema, typed string or null', () => {
        const schema = ASSISTANT_TOOLS.find((tool) => tool.name === 'propose_booking')!.input_schema as {
            required: string[]; properties: Record<string, { type: unknown; description: string }>;
        };
        expect(schema.required).toEqual(expect.arrayContaining(['client_ref', 'new_client_name']));
        for (const key of ['client_ref', 'new_client_name']) {
            expect(schema.properties[key].type).toEqual(['string', 'null']);
            expect(schema.properties[key].description).toMatch(/null/);
        }
        const slots = ASSISTANT_TOOLS.find((tool) => tool.name === 'find_free_slots')!.input_schema as {
            required: string[]; properties: Record<string, { type: unknown; enum?: unknown[] }>;
        };
        expect(slots.required).toEqual(expect.arrayContaining(['staff_id', 'branch_id', 'time_of_day']));
        expect(slots.properties.time_of_day.enum).toContain(null);
        const services = ASSISTANT_TOOLS.find((tool) => tool.name === 'list_services')!.input_schema as { required: string[] };
        expect(services.required).toEqual(['branch_id']);
    });

    test('a new client with client_ref: null (the strict form) is stored', async () => {
        const result = await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: null, new_client_name: 'Тест Проверка' });
        expect(result.isError).toBe(false);
        expect(adminRpc.mock.calls[0][1].p_payload.client).toEqual({ kind: 'new', name: 'Тест Проверка' });
    });

    test('a name sent in client_ref (new_client_name null) is taken as the new client\'s name', async () => {
        for (const name of ['Тест Проверка', 'Aigul Bekova', 'Анна-Мария']) {
            adminRpc.mockClear();
            const result = await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: name, new_client_name: null });
            expect(result.isError).toBe(false);
            expect(adminRpc.mock.calls[0][1].p_payload.client).toEqual({ kind: 'new', name });
        }
        // Not a name and not a ref: refused, saying where the name goes.
        const junk = parse((await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: 'client #12', new_client_name: null })).content);
        expect(junk).toEqual({ error: 'client_invalid', hint: expect.stringMatching(/new_client_name/) });
        // A ref-shaped value that this question did not find is still unknown_client_ref.
        const stale = parse((await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: 'c_0123456789', new_client_name: null })).content);
        expect(stale.error).toBe('unknown_client_ref');
    });

    test('both given: a known ref of this question wins; otherwise the name is used', async () => {
        const c = ctx();
        await executeAssistantTool(c, 'find_clients', { query: 'Айгуль' });
        const ref = clientRef(BIZ, `a:${ACCOUNT}`);
        const known = await executeAssistantTool(c, 'propose_booking', { ...base, client_ref: ref, new_client_name: 'Айгуль' });
        expect(known.isError).toBe(false);
        expect(adminRpc.mock.calls[0][1].p_payload.client).toEqual({ kind: 'account', account_id: ACCOUNT });
        for (const other of ['c_0123456789', 'Айгуль Бекова']) {
            adminRpc.mockClear();
            const result = await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: other, new_client_name: 'Жылдыз' });
            expect(result.isError).toBe(false);
            expect(adminRpc.mock.calls[0][1].p_payload.client).toEqual({ kind: 'new', name: 'Жылдыз' });
        }
    });

    test('every refusal leaves one log line with the tool, the code and the filled key names, never values', async () => {
        logWarn.mockClear();
        await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: null, new_client_name: '  ' });
        expect(logWarn).toHaveBeenCalledWith('AssistantTools', 'refused propose_booking client_invalid fields=service_ids,staff_id,branch_id,start_at');
        logWarn.mockClear();
        await executeAssistantTool(ctx(), 'propose_booking', { ...base, new_client_name: 'Жылдыз' });
        expect(logWarn).not.toHaveBeenCalled();
        await executeAssistantTool(ctx(), 'no_such_tool', { secret: 'SECRET' });
        expect(logWarn).toHaveBeenCalledWith('AssistantTools', 'refused unknown unknown_tool fields=secret');
        expect(JSON.stringify(logWarn.mock.calls)).not.toMatch(/SECRET|Жылдыз/);
    });

    test('invalid_input names the failing fields and why (at most 3), never the values sent', async () => {
        const result = await executeAssistantTool(ctx(), 'propose_booking', {
            client_ref: 'ref-SECRET-1', service_ids: [], staff_id: 'SECRET-2', branch_id: BRANCH, start_at: THU_14, extra: 'SECRET-3',
        });
        const value = parse(result.content);
        expect(value.error).toBe('invalid_input');
        expect(value.hint).toMatch(/^Fix and call again: /);
        expect(value.hint).toMatch(/service_ids: too short/);
        expect(value.hint).toMatch(/staff_id: invalid format \(uuid\)/);
        expect(value.hint).toMatch(/unknown field\(s\): extra/);
        expect(value.hint).not.toMatch(/SECRET/);
        const enumIssue = parse((await executeAssistantTool(ctx(), 'find_free_slots', {
            service_ids: [SVC_CUT], date_from: '2026-12-17', date_to: '2026-12-17', time_of_day: 'night-SECRET',
        })).content);
        expect(enumIssue.hint).toBe('Fix and call again: time_of_day: must be one of morning, afternoon, evening.');
    });

    test('refused proposals never use up the 3 saved drafts', async () => {
        const c = ctx();
        for (let i = 0; i < 5; i += 1) await executeAssistantTool(c, 'propose_booking', { ...base, client_ref: '', new_client_name: '' });
        const result = await executeAssistantTool(c, 'propose_booking', { ...base, new_client_name: 'Тест Проверка' });
        expect(result.isError).toBe(false);
        expect(c.booking!.drafts.count).toBe(1);
    });
});

describe('find_clients', () => {
    test('candidates with an opaque ref, name with initial, visits and date; never a phone, e-mail or key', async () => {
        const c = ctx();
        const result = await executeAssistantTool(c, 'find_clients', { query: 'Айгуль' });
        const value = parse(result.content);
        expect(value.clients).toEqual([
            { ref: clientRef(BIZ, `a:${ACCOUNT}`), name: 'Айгуль Б.', visits: 7, last_visit: '2026-11-30' },
            { ref: clientRef(BIZ, 'p:+996700000222'), name: 'Айгуль С.', visits: 1, last_visit: '2026-06-01' },
        ]);
        expect(result.content).not.toMatch(/996|example|a:|p:|Бекова|Садыкова/);
        expect(dbRpc).toHaveBeenCalledWith('business_clients_page', expect.objectContaining({ p_biz_id: BIZ, p_search: 'Айгуль' }));
        expect(c.booking!.clientRefs.size).toBe(2);
    });

    test('a card matched only by its e-mail (or phone) is not a candidate: the name must hold the query', async () => {
        const value = parse((await executeAssistantTool(ctx(), 'find_clients', { query: 'айгуль' })).content);
        expect(value.clients.map((c: { name: string }) => c.name)).toEqual(['Айгуль Б.', 'Айгуль С.']);
        expect(value.found).toBe(2);
    });

    test('a phone or an e-mail as the query is refused before any read', async () => {
        for (const query of ['0555 000 111', 'a@example.com']) {
            const result = await executeAssistantTool(ctx(), 'find_clients', { query });
            expect(parse(result.content).error).toBe('search_by_name_only');
        }
        expect(dbRpc).not.toHaveBeenCalled();
    });
});

describe('find_free_slots', () => {
    test('the slot RPC of the booking page, as the person, scoped to the business and the service branch', async () => {
        const result = parse((await executeAssistantTool(ctx(), 'find_free_slots', {
            service_ids: [SVC_CUT], date_from: '2026-12-17', date_to: '2026-12-17', time_of_day: 'afternoon',
        })).content);
        expect(dbRpc).toHaveBeenCalledWith('get_free_slots_page_v1', expect.objectContaining({
            p_biz_id: BIZ, p_branch_id: BRANCH, p_day: '2026-12-17', p_service_id: SVC_CUT, p_duration_min: null, p_staff_id: null, p_service_ids: null,
        }));
        expect(result.slots).toEqual([
            { start_at: THU_14, date: '2026-12-17', weekday: 'Thu', time: '14:00–15:00', staff: [{ id: AZAMAT, name: 'Азамат Уметов' }, { id: BEKA, name: 'Бека' }] },
            { start_at: THU_15, date: '2026-12-17', weekday: 'Thu', time: '15:00–16:00', staff: [{ id: AZAMAT, name: 'Азамат Уметов' }] },
        ]);
    });

    test('several services: the total duration, every service id, one branch', async () => {
        await executeAssistantTool(ctx(), 'find_free_slots', { service_ids: [SVC_CUT, SVC_COLOR], staff_id: AZAMAT, date_from: '2026-12-17', date_to: '2026-12-17' });
        expect(dbRpc).toHaveBeenCalledWith('get_free_slots_page_v1', expect.objectContaining({
            p_service_id: null, p_duration_min: 150, p_service_ids: [SVC_CUT, SVC_COLOR], p_staff_id: AZAMAT,
        }));
    });

    test('more than 14 days and a range in the past are input errors', async () => {
        const long = await executeAssistantTool(ctx(), 'find_free_slots', { service_ids: [SVC_CUT], date_from: '2026-12-14', date_to: '2026-12-31' });
        expect(parse(long.content).error).toBe('range_invalid');
        const past = await executeAssistantTool(ctx(), 'find_free_slots', { service_ids: [SVC_CUT], date_from: '2026-12-01', date_to: '2026-12-02' });
        expect(parse(past.content).error).toBe('range_invalid');
    });

    test('a slot less than 30 minutes ahead is left out (the dashboard lead time)', async () => {
        slots = [{ staff_id: AZAMAT, branch_id: BRANCH, start_at: '2026-12-14T03:15:00Z', end_at: '2026-12-14T04:15:00Z' },
            { staff_id: AZAMAT, branch_id: BRANCH, start_at: '2026-12-14T04:00:00Z', end_at: '2026-12-14T05:00:00Z' }];
        const result = parse((await executeAssistantTool(ctx(), 'find_free_slots', { service_ids: [SVC_CUT], date_from: '2026-12-14', date_to: '2026-12-14' })).content);
        expect(result.slots.map((s: { time: string }) => s.time)).toEqual(['10:00–11:00']);
    });
});

describe('propose_booking', () => {
    async function found(c: ToolContext) {
        await executeAssistantTool(c, 'find_clients', { query: 'Айгуль' });
        return clientRef(BIZ, `a:${ACCOUNT}`);
    }
    const base = { service_ids: [SVC_CUT], staff_id: AZAMAT, branch_id: BRANCH, start_at: THU_14 };

    test('a valid proposal stores a draft for this business and person and emits the card; it books nothing', async () => {
        const c = ctx();
        const ref = await found(c);
        const result = await executeAssistantTool(c, 'propose_booking', { ...base, client_ref: ref });
        expect(result.isError).toBe(false);
        const value = parse(result.content);
        expect(value.draft_id).toBe(DRAFT);
        expect(value.status).toBe('proposed');
        expect(value.note).toMatch(/NOT booked/);
        expect(adminRpc).toHaveBeenCalledTimes(1);
        const [name, args] = adminRpc.mock.calls[0];
        expect(name).toBe('assistant_create_booking_draft');
        expect(args.p_biz).toBe(BIZ);
        expect(args.p_actor).toBe('user-1');
        expect(args.p_payload).toEqual({
            v: 1, branch_id: BRANCH, staff_id: AZAMAT, start_at: THU_14, end_at: '2026-12-17T09:00:00Z',
            services: [{ service_id: SVC_CUT, duration_min: 60 }], client: { kind: 'account', account_id: ACCOUNT },
        });
        expect(args.p_summary).toMatchObject({ client: { name: 'Айгуль Б.', new: false }, staff_name: 'Азамат Уметов', branch_name: 'Центр', multi_branch: false, price_from: 800, price_to: 800 });
        expect(args.p_summary.client).not.toHaveProperty('full_name');
        expect(drafts).toEqual([{ draft_id: DRAFT, expires_at: '2026-12-14T03:30:00Z', summary: args.p_summary }]);
        expect(result.content).not.toMatch(/996|a:|Бекова/);
        expect(adminRpc.mock.calls.some(([n]) => /booking_request|create_internal/.test(n))).toBe(false);
    });

    test('a guest client: the card name and phone stay in the server payload, not in the summary', async () => {
        const c = ctx();
        await found(c);
        await executeAssistantTool(c, 'propose_booking', { ...base, client_ref: clientRef(BIZ, 'p:+996700000222') });
        const args = adminRpc.mock.calls[0][1];
        expect(args.p_payload.client).toEqual({ kind: 'guest', name: 'Айгуль Садыкова', phone: '+996700000222' });
        expect(JSON.stringify(args.p_summary)).not.toMatch(/996|Садыкова/);
    });

    test('a new client: the name only; a phone in the name is refused', async () => {
        const ok = await executeAssistantTool(ctx(), 'propose_booking', { ...base, new_client_name: 'Жылдыз' });
        expect(ok.isError).toBe(false);
        expect(adminRpc.mock.calls[0][1].p_payload.client).toEqual({ kind: 'new', name: 'Жылдыз' });
        expect(adminRpc.mock.calls[0][1].p_summary.client).toEqual({ name: 'Жылдыз', new: true, full_name: 'Жылдыз' });
        const bad = await executeAssistantTool(ctx(), 'propose_booking', { ...base, new_client_name: 'Жылдыз 0555123456' });
        expect(parse(bad.content).error).toBe('client_invalid');
        const phoneInRef = await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: '0555123456', new_client_name: null });
        expect(parse(phoneInRef.content).error).toBe('client_invalid');
    });

    test('a business with several branches: the card is told to name the branch', async () => {
        TABLES.branches.push({ id: '44444444-4444-4444-8444-444444444445', biz_id: BIZ, is_active: true, name: 'Юг' });
        try {
            await executeAssistantTool(ctx(), 'propose_booking', { ...base, new_client_name: 'Жылдыз' });
            expect(adminRpc.mock.calls[0][1].p_summary).toMatchObject({ branch_name: 'Центр', multi_branch: true });
        } finally {
            TABLES.branches.pop();
        }
    });

    test('a ref not found in this question (made up, or from another question) is refused', async () => {
        const result = await executeAssistantTool(ctx(), 'propose_booking', { ...base, client_ref: clientRef(BIZ, `a:${ACCOUNT}`) });
        expect(parse(result.content).error).toBe('unknown_client_ref');
        expect(adminRpc).not.toHaveBeenCalled();
    });

    test('a stale slot (taken since find_free_slots) is refused, no draft', async () => {
        const c = ctx();
        const ref = await found(c);
        slots = slots.filter((s) => !(s.staff_id === AZAMAT && s.start_at === THU_14));
        const result = await executeAssistantTool(c, 'propose_booking', { ...base, client_ref: ref });
        expect(parse(result.content).error).toBe('slot_unavailable');
        expect(adminRpc).not.toHaveBeenCalled();
        expect(drafts).toEqual([]);
    });

    test('a master, a service or a branch of another business is refused', async () => {
        const c = ctx();
        const ref = await found(c);
        const staff = await executeAssistantTool(c, 'propose_booking', { ...base, client_ref: ref, staff_id: FOREIGN_STAFF });
        expect(parse(staff.content).error).toBe('staff_invalid');
        const service = await executeAssistantTool(c, 'propose_booking', { ...base, client_ref: ref, service_ids: [SVC_FOREIGN] });
        expect(parse(service.content).error).toBe('services_invalid');
        const branch = await executeAssistantTool(c, 'propose_booking', { ...base, client_ref: ref, branch_id: BRANCH_OTHER });
        expect(parse(branch.content).error).toBe('branch_mismatch');
        expect(adminRpc).not.toHaveBeenCalled();
    });

    test(`at most ${MAX_DRAFTS_PER_QUESTION} drafts per question, also for parallel calls of one round`, async () => {
        const c = ctx();
        const results = await Promise.all(Array.from({ length: 5 }, () => executeAssistantTool(c, 'propose_booking', { ...base, new_client_name: 'Жылдыз' })));
        expect(results.filter((r) => !r.isError)).toHaveLength(MAX_DRAFTS_PER_QUESTION);
        expect(results.filter((r) => r.isError).map((r) => parse(r.content).error)).toEqual(['too_many_drafts', 'too_many_drafts']);
        expect(adminRpc).toHaveBeenCalledTimes(MAX_DRAFTS_PER_QUESTION);
    });

    test('a failed proposal does not use up a draft', async () => {
        const c = ctx();
        for (let i = 0; i < 4; i += 1) await executeAssistantTool(c, 'propose_booking', { ...base, new_client_name: 'Жылдыз 1' });
        expect(c.booking!.drafts.count).toBe(0);
    });
});
