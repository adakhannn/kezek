/**
 * «Настройки → Разделы» (docs/BUSINESS_SECTIONS.md, docs/api/BUSINESS_WORKFLOWS.md): GET/PUT /api/dashboard/sections for
 * the owner, GET /api/me/business-sections for the team, POST /admin/api/businesses/[id]/sections for support, and the one
 * refusal of a hidden section.
 */
import { POST as adminPOST } from '@/app/admin/api/businesses/[id]/sections/route';
import { POST as contactPOST } from '@/app/api/dashboard/contact-settings/route';
import { GET, PUT } from '@/app/api/dashboard/sections/route';
import { GET as memberGET } from '@/app/api/me/business-sections/route';
import { GET as offPeriodsGET } from '@/app/api/me/finance-off-periods/route';
import { BizAccessError } from '@/lib/authDiagnostics';
import { loadSectionStates, readFinanceOffPeriods, readSectionsForAdmin, sectionDenial } from '@/lib/sections/businessSections';

jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/adminHttpAccess', () => ({
    ...jest.requireActual('@/lib/adminHttpAccess'), requireCurrentSuperAdmin: jest.fn(),
}));
jest.mock('@/lib/requestAuthContext', () => ({ createRequestSupabaseClient: jest.fn() }));
jest.mock('@/lib/rateLimit', () => ({
    RateLimitConfigs: { normal: {} }, withRateLimit: jest.fn(async (_req: Request, _config: unknown, handler: () => Promise<Response>) => handler()),
}));
jest.mock('@/lib/whatsappAssistant/settings', () => ({ readWhatsAppSettings: jest.fn() }));
jest.mock('@/lib/telegramAssistant/settings', () => ({ readTelegramSettings: jest.fn() }));
jest.mock('@/lib/assistant/clientAssistantQuotaService', () => ({ readClientAssistantSettings: jest.fn() }));
jest.mock('@/lib/businessContactSettingsService', () => ({ updateBusinessContactSettings: jest.fn() }));
jest.mock('@/lib/cookies', () => ({ getLocaleFromCookieServer: jest.fn(async () => null) }));
jest.mock('next/headers', () => ({ headers: jest.fn(async () => new Headers()) }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const { getBizContextForManagers } = jest.requireMock('@/lib/authBiz');
const { getServiceClient } = jest.requireMock('@/lib/supabaseService');
const { requireCurrentSuperAdmin } = jest.requireMock('@/lib/adminHttpAccess');
const { createRequestSupabaseClient } = jest.requireMock('@/lib/requestAuthContext');
const { readWhatsAppSettings } = jest.requireMock('@/lib/whatsappAssistant/settings');
const { readTelegramSettings } = jest.requireMock('@/lib/telegramAssistant/settings');
const { readClientAssistantSettings } = jest.requireMock('@/lib/assistant/clientAssistantQuotaService');
const { updateBusinessContactSettings } = jest.requireMock('@/lib/businessContactSettingsService');
const { logWarn } = jest.requireMock('@/lib/log');

const BIZ = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const HELD = { packages: 4, package_clients: 3, package_visits: 11, promotions: 2, promotion_bookings: 5, certificates: 2, certificates_left: 3200 };
const OWED = {
    open_shifts: [{ staff_id: STAFF, name: 'Азамат', date: '2026-12-16' }], debts: [{ staff_id: STAFF, name: 'Азамат', is_active: false, amount: 1500 }],
    prepaid_packages: 1, prepaid_clients: 1, prepaid_visits: 4, certificates: 1, certificates_left: 700, advances: [], unfinished_visits: 2,
};
const ENV = { ...process.env };

type Answer = { data?: unknown; error?: { code?: string; message?: string } | null; count?: number };
let tables: Record<string, Answer>;
const rpc = jest.fn();

/** Every filter returns the chain; awaiting it or .maybeSingle() gives the table's answer. */
const from = jest.fn((table: string) => {
    const answer = { data: null, error: null, ...tables[table] };
    const chain: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer).then(resolve) };
    for (const method of ['select', 'eq', 'is']) chain[method] = jest.fn(() => chain);
    chain.maybeSingle = jest.fn(async () => answer);
    return chain;
});
const admin = { from, rpc, auth: { admin: { getUserById: jest.fn(async () => ({ data: { user: { user_metadata: { full_name: 'Айгуль' } } } })) } } };

const put = (body: unknown, headers: Record<string, string> = {}) =>
    PUT(new Request('http://localhost/api/dashboard/sections', { method: 'PUT', headers, body: JSON.stringify(body) }));
const read = () => GET(new Request('http://localhost/api/dashboard/sections'));
const off = (...sections: string[]) => ({ data: sections.map((section) => ({ section, is_on: false })) });

const openedBy = (access: string) => getBizContextForManagers.mockResolvedValue({ userId: USER, bizId: BIZ, access });

beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...ENV, SUPPLIES_ENABLED: 'true', ASSISTANT_ENABLED: 'true', CABINET_ASSISTANT_ENABLED: 'true', ANTHROPIC_API_KEY: 'test-key-not-real', RETURN_REMINDERS_ENABLED: 'true' };
    tables = {
        business_sections: { data: [] },
        businesses: { data: {
            walk_in_queue_mode: 'staff', review_requests_enabled: true, return_reminders_enabled: false,
            weekly_digest_email: true, weekly_digest_push: false, ranking_opt_out: true,
        } },
        day_off_settings: { data: { enabled: true } },
        supply_items: { count: 4 },
    };
    getServiceClient.mockReturnValue(admin);
    openedBy('owner');
    rpc.mockImplementation(async (name: string) => ({
        data: name === 'business_section_obligations' ? HELD : name === 'business_finance_obligations' ? OWED : {}, error: null,
    }));
    readWhatsAppSettings.mockResolvedValue({ ok: true, data: { connected: true, enabled: false, in_plan: false, available: false, url: null } });
    readTelegramSettings.mockResolvedValue({ ok: true, data: { connected: false, enabled: false, in_plan: true, available: false, url: null } });
    readClientAssistantSettings.mockResolvedValue({ ok: true, data: { enabled: true, exhausted_reason: null } });
});
afterAll(() => { process.env = ENV; });

describe('GET /api/dashboard/sections', () => {
    test('sections, the stored values of the features, and why one cannot be switched on', async () => {
        tables.business_sections = off('reports');
        const response = await read();
        expect(response.status).toBe(200);
        const json = await response.json();
        expect(json.sections).toEqual([
            { key: 'supplies', state: 'on' }, { key: 'visit_packages', state: 'on' }, { key: 'gift_certificates', state: 'on' }, { key: 'promotions', state: 'on' },
            { key: 'assistant', state: 'on' }, { key: 'reports', state: 'off' }, { key: 'finance', state: 'on' },
        ]);
        expect(json.obligations).toEqual(HELD);
        expect(json.finance).toEqual(OWED);
        expect(rpc).toHaveBeenCalledWith('business_section_obligations', { p_biz: BIZ });
        expect(json.supplies_pending).toBe(4);
        expect(json.features).toEqual(expect.arrayContaining([
            { key: 'walk_in_queue', mode: 'staff' },
            { key: 'whatsapp_chat', on: false, block: 'not_in_plan' },
            { key: 'review_requests', on: true },
            { key: 'digest_email', on: true },
            { key: 'digest_push', on: false },
            // The stored value is «keep out of the rankings».
            { key: 'rankings', on: false },
        ]));
        // Telegram is neither connected nor switched on: nothing to show.
        expect(json.features.some((feature: { key: string }) => feature.key === 'telegram_chat')).toBe(false);
    });

    test('a queue that could not be read is left out, never shown as off', async () => {
        tables.businesses = { error: { code: '57014' } };
        const response = await read();
        expect(response.status).toBe(200);
        expect((await response.json()).features.map((feature: { key: string }) => feature.key)).not.toContain('walk_in_queue');
    });

    test('a section this deployment does not have is not offered', async () => {
        delete process.env.SUPPLIES_ENABLED;
        const json = await (await read()).json();
        expect(json.sections.map((row: { key: string }) => row.key)).toEqual(['visit_packages', 'gift_certificates', 'promotions', 'assistant', 'reports', 'finance']);
        expect(json.supplies_pending).toBeNull();
    });

    test.each([
        ['clients still have visits', { data: HELD, error: null }, 'closing'],
        ['nobody has', { data: { ...HELD, packages: 0 }, error: null }, 'off'],
        ['it could not be read: shown, so a client is not turned away', { data: null, error: { code: '57014' } }, 'closing'],
    ])('packages switched off, %s', async (_name, held, state) => {
        tables.business_sections = off('visit_packages');
        rpc.mockResolvedValue(held);
        const json = await (await read()).json();
        expect(json.sections).toContainEqual({ key: 'visit_packages', state });
        expect((await loadSectionStates(BIZ)).visit_packages).toBe(state);
    });

    test.each([
        ['guests still have money on certificates', { data: HELD, error: null }, 'closing'],
        ['every certificate is used', { data: { ...HELD, certificates: 0, certificates_left: 0 }, error: null }, 'off'],
    ])('certificates switched off, %s', async (_name, held, state) => {
        tables.business_sections = off('gift_certificates');
        rpc.mockResolvedValue(held);
        expect((await (await read()).json()).sections).toContainEqual({ key: 'gift_certificates', state });
    });

    test('switches that could not be read are 503, not «on»', async () => {
        tables.business_sections = { error: { code: '57014' } };
        expect((await read()).status).toBe(503);
    });

    test.each([
        ['a manager', async () => { openedBy('none'); }, 403],
        ['nobody signed in', async () => { getBizContextForManagers.mockRejectedValue(new BizAccessError('NOT_AUTHENTICATED')); }, 401],
    ])('%s is refused', async (_name, arrange, status) => {
        await arrange();
        expect((await read()).status).toBe(status);
    });
});

describe('PUT /api/dashboard/sections', () => {
    test('switches through the command, as the signed-in owner of the current business', async () => {
        const response = await put({ section: 'supplies', on: false });
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('set_business_section', { p_biz: BIZ, p_section: 'supplies', p_on: false, p_actor: USER });
    });

    test.each([[{ section: 'bookings', on: false }], [{ section: 'cash', on: false }], [{ section: 'supplies' }], [{ section: 'supplies', on: false, biz_id: STAFF }]])(
        'refuses %j', async (body) => {
            expect((await put(body)).status).toBe(400);
            expect(rpc).not.toHaveBeenCalled();
        });

    test('finance stays on while something is open: 409 with what is left to settle', async () => {
        rpc.mockImplementation(async (name: string) => (name === 'set_business_section'
            ? { data: null, error: { code: 'PT409', message: 'SECTION_FINANCE_OPEN' } } : { data: OWED, error: null }));
        const response = await put({ section: 'finance', on: false });
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({
            ok: false, error: 'section_finance_open', details: { section: 'finance', finance: OWED },
            message: 'Раздел «Финансы» пока нельзя выключить: есть открытая смена, невыплаченные мастеру деньги, предоплаченный пакет с неиспользованными визитами или подарочный сертификат с остатком.',
        });
    });

    test('another business became current meanwhile: 409 and nothing changes', async () => {
        const response = await put({ section: 'supplies', on: false }, { 'x-kezek-biz-id': STAFF });
        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe('business_mismatch');
        expect(rpc).not.toHaveBeenCalled();
    });

    test('a manager is refused before the command', async () => {
        openedBy('none');
        expect((await put({ section: 'supplies', on: false })).status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });
});

describe('GET /api/me/business-sections', () => {
    const member = (query: string) => memberGET(new Request(`http://localhost/api/me/business-sections${query}`));
    beforeEach(() => createRequestSupabaseClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: USER } } }) } }));

    test('anybody on the team reads the states, for the business or the card they name', async () => {
        rpc.mockResolvedValue({ data: { biz_id: BIZ, can_edit: false, rows: [{ section: 'supplies', is_on: false }] }, error: null });
        const json = await (await member(`?staffId=${STAFF}`)).json();
        expect(rpc).toHaveBeenCalledWith('business_sections_for_member', { p_actor: USER, p_staff: STAFF });
        expect(json).toMatchObject({ ok: true, biz_id: BIZ, can_edit: false, sections: { supplies: 'off', reports: 'on' }, finance_off_since: null });
    });

    test('while finance is off: the beginning of that business day, for the visits a master may mark', async () => {
        rpc.mockResolvedValue({ data: { biz_id: BIZ, can_edit: false, rows: [{ section: 'finance', is_on: false }] }, error: null });
        // 19:30 UTC is already the next day in Bishkek.
        tables.business_finance_off_periods = { data: { off_from: '2026-12-15T19:30:00Z' } };
        tables.businesses = { data: { tz: 'Asia/Bishkek' } };
        expect(await (await member(`?staffId=${STAFF}`)).json()).toMatchObject({ sections: { finance: 'off' }, finance_off_since: '2026-12-15T18:00:00.000Z' });
        tables.business_finance_off_periods = { error: { code: '57014' } };
        expect(await (await member(`?staffId=${STAFF}`)).json()).toMatchObject({ ok: true, finance_off_since: null });
    });

    test('others are refused, a missing or malformed id is 400, no session is 401', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'SECTION_FORBIDDEN' } });
        expect((await member(`?bizId=${BIZ}`)).status).toBe(403);
        expect((await member('')).status).toBe(400);
        expect((await member('?bizId=1')).status).toBe(400);
        createRequestSupabaseClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }) } });
        expect((await member(`?bizId=${BIZ}`)).status).toBe(401);
    });
});

describe('GET /api/me/finance-off-periods', () => {
    const ask = (query: string) => offPeriodsGET(new Request(`http://localhost/api/me/finance-off-periods${query}`));
    const RANGE = 'from=2026-12-01&to=2026-12-31';
    const OFF = { off_now: true, whole: false, periods: [{ from: '2026-12-10', to: null, visits: 3, package_visits: 1, package_amount: 500 }] };
    beforeEach(() => {
        createRequestSupabaseClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: USER } } }) } });
        rpc.mockResolvedValue({ data: OFF, error: null });
        tables.staff = { data: { biz_id: BIZ } };
    });

    test('«за всё время» of a master goes to the database as it is: its limit is twenty years', async () => {
        rpc.mockResolvedValue({ data: { off_now: false, whole: false, periods: [] }, error: null });
        const response = await ask(`?staffId=${STAFF}&from=2020-01-01&to=2026-12-31`);
        expect(response.status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('read_finance_off_periods', { p_biz: BIZ, p_actor: USER, p_from: '2020-01-01', p_to: '2026-12-31', p_staff: STAFF });
        expect((await ask(`?staffId=${STAFF}&from=2000-01-01&to=2026-12-31`)).status).toBe(400);
    });

    test('a manager asks about the business, a master about himself; the database decides who may', async () => {
        const json = await (await ask(`?bizId=${BIZ}&${RANGE}`)).json();
        expect(json).toEqual({ ok: true, ...OFF });
        expect(rpc).toHaveBeenCalledWith('read_finance_off_periods', { p_biz: BIZ, p_actor: USER, p_from: '2026-12-01', p_to: '2026-12-31' });
        await ask(`?staffId=${STAFF}&${RANGE}`);
        expect(rpc).toHaveBeenLastCalledWith('read_finance_off_periods', { p_biz: BIZ, p_actor: USER, p_from: '2026-12-01', p_to: '2026-12-31', p_staff: STAFF });
        rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
        expect((await ask(`?bizId=${BIZ}&${RANGE}`)).status).toBe(403);
    });

    test('an unknown card is 403, bad input 400, no session 401, an unread answer 503 and never «finance was on»', async () => {
        tables.staff = { data: null };
        expect((await ask(`?staffId=${STAFF}&${RANGE}`)).status).toBe(403);
        for (const query of [`?${RANGE}`, `?bizId=${BIZ}&from=2026-12-31&to=2026-12-01`, `?bizId=1&${RANGE}`, `?bizId=${BIZ}`]) expect((await ask(query)).status).toBe(400);
        rpc.mockResolvedValue({ data: null, error: { code: '57014' } });
        expect((await ask(`?bizId=${BIZ}&${RANGE}`)).status).toBe(503);
        createRequestSupabaseClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }) } });
        expect((await ask(`?bizId=${BIZ}&${RANGE}`)).status).toBe(401);
    });

    test('before the migration finance was never off', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
        expect(await readFinanceOffPeriods(admin as never, { bizId: BIZ, actorId: USER, from: '2026-12-01', to: '2026-12-31' })).toEqual({ off_now: false, whole: false, periods: [] });
    });
});

describe('POST /admin/api/businesses/[id]/sections', () => {
    const call = (body: unknown) => adminPOST(new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: BIZ }) });

    test('support switches it as themselves; anybody else is refused', async () => {
        requireCurrentSuperAdmin.mockResolvedValue({ ok: true, user: { id: USER } });
        expect((await call({ section: 'reports', on: true })).status).toBe(200);
        expect(rpc).toHaveBeenCalledWith('set_business_section', { p_biz: BIZ, p_section: 'reports', p_on: true, p_actor: USER });
        rpc.mockClear();
        requireCurrentSuperAdmin.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
        expect((await call({ section: 'reports', on: true })).status).toBe(403);
        expect(rpc).not.toHaveBeenCalled();
    });

    test('the business card shows who changed a section', async () => {
        tables.business_sections = { data: [
            { section: 'reports', is_on: false, changed_by: USER, changed_at: '2026-12-16T10:00:00Z' },
            { section: 'visit_packages', is_on: false, changed_by: null, changed_at: '2026-12-16T09:00:01Z' },
        ] };
        tables.businesses = { data: { created_at: '2026-12-16T09:00:00Z' } };
        expect(await readSectionsForAdmin(admin as never, BIZ)).toEqual([
            { section: 'supplies', isOn: true, changed: null },
            { section: 'visit_packages', isOn: false, changed: { by: null, at: '2026-12-16T09:00:01Z', atCreation: true } },
            { section: 'gift_certificates', isOn: true, changed: null },
            { section: 'promotions', isOn: true, changed: null },
            { section: 'assistant', isOn: true, changed: null },
            { section: 'reports', isOn: false, changed: { by: 'Айгуль', at: '2026-12-16T10:00:00Z', atCreation: false } },
            { section: 'finance', isOn: true, changed: null },
        ]);
    });
});

describe('the one check', () => {
    test('409 section_off with a readable text, never the tariff code', async () => {
        tables.business_sections = off('supplies');
        const response = await sectionDenial(admin as never, BIZ, 'supplies');
        expect(response?.status).toBe(409);
        expect(await response?.json()).toEqual({
            ok: false, error: 'section_off', details: { section: 'supplies' },
            message: 'Раздел «Закупки» выключен. Владелец может включить его в «Настройки → Разделы».',
        });
        expect(await sectionDenial(admin as never, BIZ, 'assistant')).toBeNull();
    });

    test('before the migration nothing is off and nothing is logged; another failure is logged', async () => {
        tables.business_sections = { error: { code: 'PGRST205' } };
        expect(await sectionDenial(admin as never, BIZ, 'supplies')).toBeNull();
        expect((await loadSectionStates(BIZ)).supplies).toBe('on');
        expect(logWarn).not.toHaveBeenCalled();
        tables.business_sections = { error: { code: '57014' } };
        expect(await sectionDenial(admin as never, BIZ, 'supplies')).toBeNull();
        expect(logWarn).toHaveBeenCalled();
    });
});

describe('POST /api/dashboard/contact-settings from this screen (queue, review requests, rankings)', () => {
    const save = (body: unknown, biz?: string) => contactPOST(new Request('http://localhost/api/dashboard/contact-settings', {
        method: 'POST', headers: biz ? { 'x-kezek-biz-id': biz } : {}, body: JSON.stringify(body),
    }));
    beforeEach(() => updateBusinessContactSettings.mockResolvedValue({ ok: true, data: {} }));

    test.each([[{ walkInQueue: { mode: 'staff' } }], [{ reviewRequests: false }], [{ rankingOptOut: true }]])('%j: another business is current, 409 and nothing is written', async (body) => {
        // Not the owner there: still «another business», not «forbidden».
        openedBy('none');
        const response = await save(body, STAFF);
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ error: 'business_mismatch', message: 'Открыт другой бизнес. Обновите экран и повторите.' });
        expect(updateBusinessContactSettings).not.toHaveBeenCalled();
    });

    test('the same business, or no header: saved', async () => {
        expect((await save({ reviewRequests: false }, BIZ)).status).toBe(200);
        expect((await save({ reviewRequests: false })).status).toBe(200);
        expect(updateBusinessContactSettings).toHaveBeenCalledTimes(2);
    });
});
