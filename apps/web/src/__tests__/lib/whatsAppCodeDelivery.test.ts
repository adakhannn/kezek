/** B-019: what Meta answered about a sign-in code is kept without the phone, and never costs the sign-in. */
import { createHash } from 'node:crypto';

import { sendWhatsApp, WhatsAppSendError } from '@/lib/senders/whatsapp';
import { createSupabaseAdminClient } from '@/lib/supabaseHelpers';
import { readLoginCodesHealth, recordWhatsAppCodeStatuses } from '@/lib/whatsAppCodeDelivery';
import { sendWhatsAppOtpTemplate } from '@/lib/whatsAppOtpTemplate';
import { parseWhatsAppDeliveryStatuses } from '@/lib/whatsappInbox/parse';

jest.mock('@/lib/senders/whatsapp', () => ({ ...jest.requireActual('@/lib/senders/whatsapp'), sendWhatsApp: jest.fn() }));
jest.mock('@/lib/supabaseHelpers', () => ({ createSupabaseAdminClient: jest.fn() }));
jest.mock('@/lib/log', () => ({ logWarn: jest.fn(), logError: jest.fn(), logDebug: jest.fn() }));

const abortSignal = jest.fn();
const rpc = jest.fn((..._args: unknown[]) => ({ abortSignal }));
const sha = (id: string) => createHash('sha256').update(id).digest('hex');
const message = { to: '+996500571234', text: 'x', template: { name: 'kezek_code', language: 'ru' } };

beforeEach(() => {
    jest.clearAllMocks();
    abortSignal.mockResolvedValue({ data: null, error: null });
    jest.mocked(createSupabaseAdminClient).mockReturnValue({ rpc } as never);
});

test('an accepted code: the hash of the message id and the last four digits', async () => {
    jest.mocked(sendWhatsApp).mockResolvedValue({ messages: [{ id: 'wamid.SECRET' }] });
    await sendWhatsAppOtpTemplate(message, 'login');
    expect(rpc).toHaveBeenCalledWith('record_whatsapp_code_send', { p_purpose: 'login', p_phone_tail: '1234', p_message_hash: sha('wamid.SECRET'), p_error_code: null });
    expect(JSON.stringify(rpc.mock.calls)).not.toMatch(/SECRET|99650057/);
});

test('a refusal keeps the code of Meta and the error goes on', async () => {
    const refused = new WhatsAppSendError('no', 131042);
    jest.mocked(sendWhatsApp).mockRejectedValue(refused);
    await expect(sendWhatsAppOtpTemplate(message, 'profile')).rejects.toBe(refused);
    expect(rpc).toHaveBeenCalledWith('record_whatsapp_code_send', { p_purpose: 'profile', p_phone_tail: '1234', p_message_hash: null, p_error_code: 'whatsapp_131042' });
});

test('a database that fails does not cost the sign-in', async () => {
    jest.mocked(sendWhatsApp).mockResolvedValue({ messages: [{ id: 'wamid.1' }] });
    abortSignal.mockResolvedValue({ data: null, error: { message: 'down' } });
    await expect(sendWhatsAppOtpTemplate(message, 'login')).resolves.toBe('ru');
    jest.mocked(createSupabaseAdminClient).mockImplementation(() => { throw new Error('no key'); });
    await expect(sendWhatsAppOtpTemplate(message, 'login')).resolves.toBe('ru');
});

test('the callback: delivered and read are one, sent says nothing new', async () => {
    const body = { entry: [{ changes: [{ value: { metadata: { phone_number_id: '1' }, statuses: [
        { id: 'a', status: 'sent' }, { id: 'b', status: 'delivered' }, { id: 'c', status: 'read' }, { id: 'd', status: 'failed', errors: [{ code: 131026 }] }, null,
    ] } }] }] };
    const statuses = parseWhatsAppDeliveryStatuses(body, '1');
    expect(statuses).toEqual([
        { provider_id: 'd', status: 'failed', error_code: 'whatsapp_131026' },
        { provider_id: 'b', status: 'delivered', error_code: null }, { provider_id: 'c', status: 'delivered', error_code: null },
    ]);
    await recordWhatsAppCodeStatuses({ rpc } as never, statuses);
    expect(rpc).toHaveBeenCalledWith('record_whatsapp_code_statuses', { p_statuses: expect.arrayContaining([{ hash: sha('d'), status: 'failed', error_code: 'whatsapp_131026' }]) });
    rpc.mockClear();
    await recordWhatsAppCodeStatuses({ rpc } as never, []);
    expect(rpc).not.toHaveBeenCalled();
});

test('health: the last code decides; unreadable is not «fine»', async () => {
    const client = (answer: unknown) => ({ from: () => ({ select: () => ({ order: () => ({ limit: async () => answer }) }) }) }) as never;
    const row = (status: string) => ({ id: status, purpose: 'login', phone_tail: '1234', status, error_code: null, created_at: '2026-12-20T10:00:00Z' });
    await expect(readLoginCodesHealth(client({ data: [row('failed'), row('delivered')], error: null }))).resolves.toMatchObject({ ok: false });
    await expect(readLoginCodesHealth(client({ data: [row('delivered'), row('failed')], error: null }))).resolves.toMatchObject({ ok: true });
    await expect(readLoginCodesHealth(client({ data: [], error: null }))).resolves.toEqual({ ok: true, recent: [] });
    await expect(readLoginCodesHealth(client({ data: null, error: { message: 'x' } }))).resolves.toBeNull();
});
