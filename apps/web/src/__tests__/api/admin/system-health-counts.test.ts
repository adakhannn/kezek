import { GET as systemHealth } from '@/app/admin/api/system-health/route';
import { GET as metrics } from '@/app/admin/api/metrics/route';
import { checkCurrentUserIsSuperAdmin } from '@/lib/adminAccess';
import { createSupabaseServerClient } from '@/lib/supabaseHelpers';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseServerClient: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/adminAccess', () => ({ checkCurrentUserIsSuperAdmin: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logDebug: jest.fn(), logWarn: jest.fn() }));
jest.mock('@/lib/cronExecutionHealth', () => ({
    readCronExecutionHealth: jest.fn().mockResolvedValue([]),
    ratingsRecalcFreshness: jest.fn(() => ({ lastSuccessAt: '2026-12-13T00:00:00Z', daysSinceLastRun: 0, ok: true })),
}));
jest.mock('@/lib/integrationsStatusService', () => ({
    getIntegrationsStatus: jest.fn().mockResolvedValue({
        whatsapp: { ok: true, configured: true }, telegram: { ok: true, configured: true },
    }),
}));

type Call = { table: string; filters: Array<[string, ...unknown[]]>; head: boolean };

/** A PostgREST-like chain: head:true count queries answer `{ data: null, count }`, as Supabase does. */
function serviceClient(answer: (call: Call) => { data?: unknown; count?: number | null }) {
    const calls: Call[] = [];
    const from = jest.fn((table: string) => {
        const call: Call = { table, filters: [], head: false };
        calls.push(call);
        const chain: Record<string, unknown> = {};
        for (const method of ['eq', 'gte', 'lt', 'lte', 'like', 'or', 'order', 'limit', 'range']) {
            chain[method] = jest.fn((...args: unknown[]) => { call.filters.push([method, ...args]); return chain; });
        }
        chain.select = jest.fn((_columns: string, options?: { head?: boolean }) => { call.head = Boolean(options?.head); return chain; });
        chain.maybeSingle = jest.fn(async () => ({ data: answer(call).data ?? null, error: null }));
        chain.then = (resolve: (value: unknown) => unknown) => {
            const result = answer(call);
            return Promise.resolve({ data: call.head ? null : result.data ?? [], count: result.count ?? null, error: null }).then(resolve);
        };
        return chain;
    });
    return { client: { from, rpc: jest.fn() }, calls };
}

const getUser = jest.fn();

beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createSupabaseServerClient).mockResolvedValue({ auth: { getUser } } as unknown as Awaited<ReturnType<typeof createSupabaseServerClient>>);
    getUser.mockResolvedValue({ data: { user: { id: 'admin' } }, error: null });
    jest.mocked(checkCurrentUserIsSuperAdmin).mockResolvedValue({ isSuperAdmin: true, error: null });
});

describe('system health', () => {
    it('reads error counts from count, not from the empty data of a head request', async () => {
        const { client } = serviceClient((call) => {
            const has = (method: string, value: unknown) => call.filters.some(([m, , v]) => m === method && v === value);
            if (call.table === 'staff_shifts') return { count: 3 };
            if (call.table === 'api_request_metrics' && call.head) return { count: 12 };
            if (call.table === 'analytics_events' && has('eq', 'mobile_whatsapp_login_failed')) return { count: 6 };
            if (call.table === 'analytics_events' && has('eq', 'telegram_mobile_login_failed')) return { count: 1 };
            if (call.table === 'analytics_events' && has('eq', 'mobile_whatsapp_login_success')) return { data: { created_at: '2026-12-13T08:00:00Z' } };
            if (call.table === 'analytics_events' && has('eq', 'telegram_mobile_login_approved')) return { data: { created_at: '2026-12-12T08:00:00Z' } };
            return { data: [] };
        });
        jest.mocked(getServiceClient).mockReturnValue(client as unknown as ReturnType<typeof getServiceClient>);
        const body = await (await systemHealth(new Request('http://localhost/admin/api/system-health'))).json();
        expect(body.data.cronJobs.shifts).toEqual(expect.objectContaining({ ok: false, openShiftsOlderThan2Days: 3 }));
        expect(body.data.apiMetrics.recentErrors).toBe(12);
        expect(body.data.apiMetrics.ok).toBe(false);
        expect(body.data.uiErrors).toEqual(expect.objectContaining({ ok: false, recentErrors: 12 }));
        expect(body.data.integrations.whatsapp).toEqual(expect.objectContaining({ lastSuccessDate: '2026-12-13T08:00:00Z', recentFailures: 6, ok: false }));
        expect(body.data.integrations.telegram).toEqual(expect.objectContaining({ lastSuccessDate: '2026-12-12T08:00:00Z', recentFailures: 1, ok: true }));
    });

    it('answers 503 when the role lookup fails', async () => {
        jest.mocked(checkCurrentUserIsSuperAdmin).mockResolvedValue({ isSuperAdmin: false, error: { message: 'timeout' } });
        expect((await systemHealth(new Request('http://localhost/admin/api/system-health'))).status).toBe(503);
        expect(getServiceClient).not.toHaveBeenCalled();
    });
});

describe('API metrics dates', () => {
    it('reads whole Bishkek days: endDate is half-open at the next midnight', async () => {
        const { client, calls } = serviceClient(() => ({ data: [], count: 0 }));
        jest.mocked(getServiceClient).mockReturnValue(client as unknown as ReturnType<typeof getServiceClient>);
        const response = await metrics(new Request('http://localhost/admin/api/metrics?startDate=2026-12-01&endDate=2026-12-13'));
        expect(response.status).toBe(200);
        expect(calls[0].filters).toEqual(expect.arrayContaining([
            ['gte', 'created_at', '2026-11-30T18:00:00.000Z'],
            ['lt', 'created_at', '2026-12-13T18:00:00.000Z'],
        ]));
        expect(calls[0].filters.some(([method]) => method === 'lte')).toBe(false);
    });
});
