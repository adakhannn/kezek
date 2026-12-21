import { getBizContextForManagers } from '@/lib/authBiz';
import { runServiceMasterHttp } from '@/lib/serviceMasterHttpService';
import { getServiceClient } from '@/lib/supabaseService';

jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

const SERVICE = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';

describe('PUT /api/dashboard/services/[id]/masters (audit M19)', () => {
    let service: unknown;
    let master: unknown;
    let writeError: unknown;
    const filters = jest.fn();
    const upsert = jest.fn();
    const remove = jest.fn();

    const put = (body: unknown, id = SERVICE, headers: Record<string, string> = {}) => runServiceMasterHttp(
        new Request('http://localhost/x', { method: 'PUT', body: JSON.stringify(body), headers }), { params: Promise.resolve({ id }) });

    beforeEach(() => {
        jest.clearAllMocks();
        service = { id: SERVICE, branch_id: 'branch-1' };
        master = { id: STAFF, branch_id: 'branch-1', is_active: true };
        writeError = null;
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ bizId: 'biz-1' });
        const from = (table: string) => {
            const chain: Record<string, unknown> = {};
            chain.select = () => chain;
            chain.eq = (...args: unknown[]) => { filters(table, ...args); return chain; };
            chain.maybeSingle = async () => ({ data: table === 'services' ? service : master, error: null });
            chain.upsert = (...args: unknown[]) => { upsert(...args); return Promise.resolve({ error: writeError }); };
            chain.delete = () => { remove(); return chain; };
            chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ error: writeError }).then(resolve);
            return chain;
        };
        (getServiceClient as jest.Mock).mockReturnValue({ from });
    });

    test('on: one row per pair, a repeat is safe; both ids are looked up inside the caller\'s business', async () => {
        const response = await put({ staff_id: STAFF, enabled: true });
        expect(response.status).toBe(200);
        expect(upsert).toHaveBeenCalledWith({ service_id: SERVICE, staff_id: STAFF, is_active: true }, { onConflict: 'service_id,staff_id' });
        expect(filters).toHaveBeenCalledWith('services', 'biz_id', 'biz-1');
        expect(filters).toHaveBeenCalledWith('staff', 'biz_id', 'biz-1');
    });

    test('off: only this pair is removed, also for a master who left the branch', async () => {
        master = { id: STAFF, branch_id: 'branch-2', is_active: false };
        expect((await put({ staff_id: STAFF, enabled: false })).status).toBe(200);
        expect(remove).toHaveBeenCalledTimes(1);
        expect(filters).toHaveBeenCalledWith('service_staff', 'service_id', SERVICE);
        expect(filters).toHaveBeenCalledWith('service_staff', 'staff_id', STAFF);
    });

    test.each([['service', () => { service = null; }], ['master', () => { master = null; }]])('a %s of another business is 404 and nothing is written', async (_name, hide) => {
        hide();
        expect((await put({ staff_id: STAFF, enabled: true })).status).toBe(404);
        expect((await put({ staff_id: STAFF, enabled: false })).status).toBe(404);
        expect(upsert).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
    });

    test.each([[{ branch_id: 'branch-2', is_active: true }], [{ branch_id: 'branch-1', is_active: false }]])('switching on a master of another branch or an inactive one is 409: %j', async (state) => {
        master = { id: STAFF, ...state };
        const response = await put({ staff_id: STAFF, enabled: true });
        expect(response.status).toBe(409);
        expect(upsert).not.toHaveBeenCalled();
    });

    test('the business on screen is another than the current one: 409 and nothing is read or written', async () => {
        const BIZ = '33333333-3333-4333-8333-333333333333';
        (getBizContextForManagers as jest.Mock).mockResolvedValue({ bizId: BIZ });
        const refused = await put({ staff_id: STAFF, enabled: true }, SERVICE, { 'X-Kezek-Biz-Id': SERVICE });
        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ error: 'business_mismatch' });
        expect(filters).not.toHaveBeenCalled();
        expect((await put({ staff_id: STAFF, enabled: true }, SERVICE, { 'X-Kezek-Biz-Id': BIZ })).status).toBe(200);
    });

    test.each([[{}], [{ staff_id: 'x', enabled: true }], [{ staff_id: STAFF }], [{ staff_id: STAFF, enabled: 'yes' }]])('a bad body is 400: %j', async (body) => {
        expect((await put(body)).status).toBe(400);
    });

    test('a failed write is 500 without the database text', async () => {
        writeError = { message: 'secret detail' };
        const response = await put({ staff_id: STAFF, enabled: true });
        expect(response.status).toBe(500);
        expect(JSON.stringify(await response.json())).not.toContain('secret detail');
    });
});
