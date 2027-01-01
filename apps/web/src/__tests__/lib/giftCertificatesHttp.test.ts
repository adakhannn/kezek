import { GET as financeGet } from '@/app/api/dashboard/finance/certificates/route';
import { POST as cancelPost } from '@/app/api/dashboard/gift-certificates/[id]/cancel/route';
import { POST as extendPost } from '@/app/api/dashboard/gift-certificates/[id]/extend/route';
import { POST as reissuePost } from '@/app/api/dashboard/gift-certificates/[id]/reissue/route';
import { GET as cardGet } from '@/app/api/dashboard/gift-certificates/[id]/route';
import { GET as listGet, POST as sellPost } from '@/app/api/dashboard/gift-certificates/route';
import { POST as linePost } from '@/app/api/staff/shift/certificate/route';
import { getBizContextForManagers, getStaffContextForRequest } from '@/lib/authBiz';
import { planFeatureDenial } from '@/lib/billing/planAccess';
import { readCertificatePage } from '@/lib/giftCertificates';

const mockRpc = jest.fn();
jest.mock('@/lib/authBiz', () => ({ getBizContextForManagers: jest.fn(), getStaffContextForRequest: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: jest.fn(() => ({ rpc: mockRpc })) }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn(() => ({ rpc: mockRpc })) }));
jest.mock('@/lib/billing/planAccess', () => ({ planFeatureDenial: jest.fn() }));
jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn(), logInfo: jest.fn() }));

const id = '550e8400-e29b-41d4-a716-446655440001';
const key = '550e8400-e29b-41d4-a716-446655440002';
const biz = '550e8400-e29b-41d4-a716-446655440003';
const certificate = { id, code: '7KQM2X9DVT4B', left: 2000, state: 'active' };
const context = { params: Promise.resolve({ id }) };
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const get = (path: string) => new Request(`http://localhost${path}`);
const refused = (message: string, code = 'PT409') => mockRpc.mockResolvedValue({ data: null, error: { code, message } });

beforeEach(() => {
    jest.clearAllMocks();
    (getBizContextForManagers as jest.Mock).mockResolvedValue({ supabase: {}, userId: 'owner', bizId: biz });
    (getStaffContextForRequest as jest.Mock).mockResolvedValue({ supabase: {}, userId: 'master', bizId: biz, staffId: 'card' });
    (planFeatureDenial as jest.Mock).mockResolvedValue(null);
});

describe('selling', () => {
    const sale = { amount: 2000, paymentMethod: 'cash', recipientName: ' Айгуль ', giverName: null };

    it('passes the sale and its key to the database', async () => {
        mockRpc.mockResolvedValue({ data: { replayed: false, certificate }, error: null });
        const response = await sellPost(post('/api/dashboard/gift-certificates', sale, { 'idempotency-key': key }));
        expect(response.status).toBe(200);
        expect((await response.json()).data.certificate).toEqual(certificate);
        expect(mockRpc).toHaveBeenCalledWith('sell_gift_certificate', expect.objectContaining({
            p_biz_id: biz, p_actor_id: 'owner', p_amount: 2000, p_payment_method: 'cash', p_recipient_name: 'Айгуль', p_request_id: key,
        }));
    });
    it.each([
        ['no key', sale, {}],
        ['a part of a som', { ...sale, amount: 100.5 }, { 'idempotency-key': key }],
        ['nothing', { ...sale, amount: 0 }, { 'idempotency-key': key }],
        ['more than a million', { ...sale, amount: 1_000_001 }, { 'idempotency-key': key }],
        ['a long name', { ...sale, giverName: 'я'.repeat(81) }, { 'idempotency-key': key }],
        ['an unknown field', { ...sale, code: 'MINE' }, { 'idempotency-key': key }],
    ])('refuses %s without asking the database', async (_name, body, headers) => {
        expect((await sellPost(post('/api/dashboard/gift-certificates', body, headers as Record<string, string>))).status).toBe(400);
        expect(mockRpc).not.toHaveBeenCalled();
    });
    it('is a feature of the tariff', async () => {
        (planFeatureDenial as jest.Mock).mockResolvedValue(Response.json({ ok: false }, { status: 403 }));
        expect((await sellPost(post('/api/dashboard/gift-certificates', sale, { 'idempotency-key': key }))).status).toBe(403);
        expect(mockRpc).not.toHaveBeenCalled();
    });
});

describe('what is sold is honoured on any tariff', () => {
    beforeEach(() => { (planFeatureDenial as jest.Mock).mockResolvedValue(Response.json({ ok: false }, { status: 403 })); });

    it.each([
        ['extend', extendPost, { version: 1, validUntil: '2029-01-01' }, 'extend_gift_certificate', { p_version: 1, p_valid_until: '2029-01-01' }],
        ['reissue', reissuePost, { version: 2 }, 'reissue_gift_certificate', { p_version: 2 }],
        ['cancel', cancelPost, { version: 3, reason: 'Передумали', expectedRefund: 1300 }, 'cancel_gift_certificate', { p_version: 3, p_reason: 'Передумали', p_expected_refund: 1300 }],
    ] as const)('%s', async (name, handler, body, command, args) => {
        mockRpc.mockResolvedValue({ data: certificate, error: null });
        expect((await handler(post(`/api/dashboard/gift-certificates/${id}/${name}`, body), context)).status).toBe(200);
        expect(mockRpc).toHaveBeenCalledWith(command, { p_biz_id: biz, p_actor_id: 'owner', p_certificate_id: id, ...args });
        expect(planFeatureDenial).not.toHaveBeenCalled();
    });
    it('the list, the card and the report', async () => {
        mockRpc.mockResolvedValueOnce({ data: { items: [], owed: 0, active: 0, finished: 0, hasMore: false }, error: null });
        expect((await listGet(get('/api/dashboard/gift-certificates?finished=1&search=7KQM'))).status).toBe(200);
        expect(mockRpc).toHaveBeenLastCalledWith('list_gift_certificates', expect.objectContaining({ p_finished: true, p_search: '7KQM', p_limit: 50 }));
        mockRpc.mockResolvedValueOnce({ data: { ...certificate, uses: [], events: [] }, error: null });
        expect((await cardGet(get(`/api/dashboard/gift-certificates/${id}`), context)).status).toBe(200);
        mockRpc.mockResolvedValueOnce({ data: { sales: {}, refunds: {}, used: {}, advanceRemaining: 0 }, error: null });
        expect((await financeGet(get('/api/dashboard/finance/certificates?dateFrom=2027-01-01&dateTo=2027-01-31'))).status).toBe(200);
    });
});

describe('a line of a shift', () => {
    const line = { itemId: id, code: '7KQM-2X9D-VT4B', expectedRevision: 4 };
    const answer = { itemId: id, certificateId: key, certificateAmount: 700, left: 1300, revision: 5 };

    it('a master pays their own line', async () => {
        mockRpc.mockResolvedValue({ data: answer, error: null });
        expect(await (await linePost(post('/api/staff/shift/certificate', line))).json()).toMatchObject({ ok: true, data: answer });
        expect(mockRpc).toHaveBeenCalledWith('set_shift_line_certificate', { p_biz_id: biz, p_staff_id: 'card', p_actor_id: 'master', p_item_id: id, p_code: line.code, p_expected_revision: 4 });
        expect(getBizContextForManagers).not.toHaveBeenCalled();
    });
    it('the owner does it for a master, and takes it off', async () => {
        mockRpc.mockResolvedValue({ data: { ...answer, certificateId: null, certificateAmount: 0 }, error: null });
        expect((await linePost(post('/api/staff/shift/certificate', { ...line, code: null, staffId: key }))).status).toBe(200);
        expect(mockRpc).toHaveBeenCalledWith('set_shift_line_certificate', expect.objectContaining({ p_staff_id: key, p_actor_id: 'owner', p_code: null }));
    });
    it.each([
        ['CERTIFICATE_NOT_FOUND', 'P0002', 404], ['CERTIFICATE_EXPIRED', 'PT409', 409], ['CERTIFICATE_CANCELLED', 'PT409', 409],
        ['CERTIFICATE_EMPTY', 'PT409', 409], ['CERTIFICATE_SOLD_LATER', 'PT409', 409], ['SHIFT_STALE', 'PT409', 409], ['SHIFT_CLOSED', 'PT409', 409],
    ])('%s is said in words', async (message, sqlState, status) => {
        refused(message, sqlState);
        const response = await linePost(post('/api/staff/shift/certificate', line));
        const json = await response.json();
        expect(response.status).toBe(status);
        expect(json.message).toMatch(/[а-я]/i);
        expect(json.message).not.toContain(message);
    });
    it('a busy shift can be tried again; an unknown error stays in the log', async () => {
        refused('canceling statement due to lock timeout', '55P03');
        expect((await linePost(post('/api/staff/shift/certificate', line))).status).toBe(503);
        refused('relation "secret" does not exist', '42P01');
        const response = await linePost(post('/api/staff/shift/certificate', line));
        expect(response.status).toBe(500);
        expect(JSON.stringify(await response.json())).not.toContain('secret');
    });
});

describe('the page behind the QR', () => {
    it('null for an unknown code; a failed read is not «no such certificate»', async () => {
        const client = { rpc: mockRpc } as never;
        mockRpc.mockResolvedValueOnce({ data: null, error: null });
        expect(await readCertificatePage(client, '7KQM2X9DVT4B', null)).toBeNull();
        mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'down' } });
        await expect(readCertificatePage(client, '7KQM2X9DVT4B', null)).rejects.toMatchObject({ message: 'down' });
    });
});
