/** @jest-environment node */
import { runBranchCreateHttp } from '@/lib/branchCreateHttpService';
import { runDashboardReturnRemindersHttp } from '@/lib/returnReminders/returnRemindersHttp';
import { runSelfStaffCardHttp } from '@/lib/staffSelfCardHttpService';
import { runSupplySettingsHttp } from '@/lib/supplies/suppliesHttp';
import { runCreateVisitPackagePlanHttp } from '@/lib/visitPackagePlansHttpService';

/*
 * B-016: these writes act on the current business and name no branch, master or service of it, so a page left open on
 * another business changed the wrong one. X-Kezek-Biz-Id of another business: 409 and the database is not touched.
 */
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/bizContextRuntimeHelpers', () => ({
    ...jest.requireActual('@/lib/bizContextRuntimeHelpers'), createServiceRoleClientWithFallback: () => jest.requireMock('@/lib/supabaseService').getServiceClient(),
}));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));

const CURRENT = '11111111-1111-4111-8111-111111111111';
const OPENED = '22222222-2222-4222-8222-222222222222';
const from = jest.fn(() => { throw new Error('the database was asked'); });
const rpc = jest.fn(() => { throw new Error('the database was asked'); });
const env = { ...process.env };

beforeEach(() => {
    from.mockClear();
    rpc.mockClear();
    process.env.SUPPLIES_ENABLED = 'true';
    process.env.RETURN_REMINDERS_ENABLED = 'true';
    const db = { from, rpc };
    jest.requireMock('@/lib/supabaseService').getServiceClient.mockReturnValue(db);
    jest.requireMock('@/lib/authBiz').getBizContextForManagers.mockResolvedValue({ supabase: db, userId: 'u1', bizId: CURRENT, business: { id: CURRENT, owner_id: 'u1' } });
});
afterAll(() => { process.env = env; });

const plan = { name_ru: 'Пакет', visit_count: 5, validity_days: 30, discount_type: 'percent', discount_value: 10 };
const ROUTES: [string, (req: Request) => Promise<Response>, string, unknown][] = [
    ['a new branch', runBranchCreateHttp, 'POST', { name: 'Центр' }],
    ['a new visit package', runCreateVisitPackagePlanHttp, 'POST', plan],
    ['the owner\'s own staff card', runSelfStaffCardHttp, 'POST', {}],
    ['supplies settings', runSupplySettingsHttp, 'PUT', { staffCanAdd: false }],
    ['return reminder settings (read)', (req) => runDashboardReturnRemindersHttp(req), 'GET', undefined],
];

test.each(ROUTES)('%s: another business is current, 409 and no database call', async (_name, run, method, body) => {
    const response = await run(new Request('http://localhost/api', { method, headers: { 'x-kezek-biz-id': OPENED }, body: body === undefined ? undefined : JSON.stringify(body) }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('business_mismatch');
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
});

test.each(ROUTES)('%s: the same business, or no header (the app before this version), goes on', async (_name, run, method, body) => {
    for (const headers of [{ 'x-kezek-biz-id': CURRENT }, {}]) {
        from.mockClear();
        rpc.mockClear();
        const response = await run(new Request('http://localhost/api', { method, headers: headers as Record<string, string>, body: body === undefined ? undefined : JSON.stringify(body) })).catch(() => null);
        expect(response?.status).not.toBe(409);
        expect(from.mock.calls.length + rpc.mock.calls.length).toBeGreaterThan(0);
    }
});
