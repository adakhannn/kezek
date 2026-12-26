import {
    deliverShiftNotification,
    runShiftNotificationWorker,
    scheduleShiftCloseNotification,
    type ShiftOutboxRow,
} from '@/lib/notifications/shiftNotificationOutbox';

jest.mock('next/server', () => ({ after: jest.fn(() => { throw new Error('outside a request'); }) }));
jest.mock('@/lib/env', () => ({ getResendApiKey: () => 'synthetic-key', getEmailFrom: jest.fn(() => 'Kelchi <synthetic@example.invalid>') }));
jest.mock('@/lib/log', () => ({ logDebug: jest.fn(), logError: jest.fn() }));
jest.mock('@/lib/supabaseService', () => ({ getServiceClient: jest.fn() }));
const { getEmailFrom } = jest.requireMock('@/lib/env');
const { logError } = jest.requireMock('@/lib/log');

const row: ShiftOutboxRow = {
    id: 'outbox-1', shift_id: 'shift-1', biz_id: 'biz-1', event: 'shift_closed',
    recipient_user_ids: ['staff-user', 'owner-user'], sent_user_ids: [], lease_token: 'lease-1', attempts: 1,
};
const shift = {
    id: 'shift-1', staff_id: 'staff-1', biz_id: 'biz-1', shift_date: '2026-12-10', status: 'closed',
    total_amount: 1500, master_share: 900, salon_share: 600, hours_worked: 8, guaranteed_amount: null, topup_amount: null,
};

function builder(result: unknown) {
    const b: Record<string, jest.Mock> = {};
    for (const key of ['select', 'eq', 'in']) b[key] = jest.fn(() => b);
    b.maybeSingle = jest.fn(async () => result);
    (b as unknown as { then: unknown }).then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return b;
}

function admin(options: { shift?: unknown; staffUser?: string | null; emails?: Record<string, string | null>; claim?: unknown; claimError?: unknown; finish?: string } = {}) {
    const rpc = jest.fn(async (name: string) => {
        if (name === 'claim_shift_notifications') return options.claimError ? { data: null, error: options.claimError } : { data: options.claim ?? [row], error: null };
        return { data: options.finish ?? 'sent', error: null };
    });
    return {
        rpc,
        from: jest.fn((table: string) => {
            if (table === 'staff_shifts') return builder({ data: options.shift === undefined ? shift : options.shift, error: null });
            if (table === 'staff') return builder({ data: { full_name: 'Aida', user_id: options.staffUser === undefined ? 'staff-user' : options.staffUser }, error: null });
            if (table === 'staff_shift_items') return builder({ count: 3, error: null });
            return builder({ data: [{ id: 'owner-user', preferred_locale: 'en' }], error: null });
        }),
        auth: { admin: { getUserById: jest.fn(async (id: string) => ({ data: { user: { email: options.emails?.[id] === undefined ? `${id}@example.invalid` : options.emails[id] } }, error: null })) } },
    };
}

beforeEach(() => { jest.clearAllMocks(); global.fetch = jest.fn(async () => { throw new Error('no network in tests'); }) as never; getEmailFrom.mockReturnValue('Kelchi <synthetic@example.invalid>'); });

test('each recipient gets the letter in their own language, with the shift totals', async () => {
    const send = jest.fn(async () => ({ ok: true, status: 200 }));
    const result = await deliverShiftNotification(admin() as never, row, send);
    expect(result).toEqual({ outcome: 'sent', sentUserIds: ['staff-user', 'owner-user'] });
    const calls = send.mock.calls as unknown as Array<[{ to: string; subject: string; text: string }]>;
    expect(calls.map(([message]) => message.to)).toEqual(['staff-user@example.invalid', 'owner-user@example.invalid']);
    expect(calls[0][0].subject).toContain('Смена закрыта');
    expect(calls[1][0].subject).toContain('Shift closed');
    expect(calls[0][0].text).toContain('1500');
});

test('a retry skips recipients that already have the letter', async () => {
    const send = jest.fn(async () => ({ ok: true, status: 200 }));
    await deliverShiftNotification(admin() as never, { ...row, sent_user_ids: ['staff-user'] }, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls as unknown as Array<[{ to: string }]>)[0][0].to).toBe('owner-user@example.invalid');
});

test('a provider outage is a retry and keeps who was already sent', async () => {
    const send = jest.fn()
        .mockResolvedValueOnce({ ok: true, status: 200 })
        .mockResolvedValueOnce({ ok: false, status: 503 });
    expect(await deliverShiftNotification(admin() as never, row, send)).toEqual({ outcome: 'retry', sentUserIds: ['staff-user'], error: 'provider_unavailable' });
});

test('a refused address for every recipient fails for good; a missing master e-mail is skipped', async () => {
    const refused = jest.fn(async () => ({ ok: false, status: 422 }));
    expect((await deliverShiftNotification(admin() as never, row, refused)).outcome).toBe('failed');
    const send = jest.fn();
    expect(await deliverShiftNotification(admin({ emails: { 'staff-user': null } }) as never, row, send)).toMatchObject({ outcome: 'skipped', error: 'no_staff_email' });
    expect(send).not.toHaveBeenCalled();
});

test('a reopened shift is skipped; no sender address is a retry', async () => {
    expect((await deliverShiftNotification(admin({ shift: { ...shift, status: 'open' } }) as never, row, jest.fn())).outcome).toBe('skipped');
    getEmailFrom.mockReturnValue('');
    expect(await deliverShiftNotification(admin() as never, row, jest.fn())).toMatchObject({ outcome: 'retry', error: 'email_not_configured' });
});

test('the worker claims, sends and reports each row to the outbox', async () => {
    const client = admin();
    const send = jest.fn(async () => ({ ok: true, status: 200 }));
    const result = await runShiftNotificationWorker({ admin: client as never, send });
    expect(result).toEqual({ claimed: 1, sent: 1, skipped: 0, retried: 0, failed: 0, errors: 0 });
    expect(client.rpc).toHaveBeenCalledWith('claim_shift_notifications', { p_limit: 20, p_lease_seconds: 90, p_shift_id: null });
    expect(client.rpc).toHaveBeenCalledWith('finish_shift_notification', {
        p_id: 'outbox-1', p_lease_token: 'lease-1', p_outcome: 'sent', p_error: null, p_sent_user_ids: ['staff-user', 'owner-user'],
    });
});

test('a row that ran out of attempts is logged as a Sentry issue', async () => {
    const result = await runShiftNotificationWorker({ admin: admin({ finish: 'failed' }) as never, send: jest.fn(async () => ({ ok: false, status: 500 })) });
    expect(result.failed).toBe(1);
    expect(logError).toHaveBeenCalledWith('ShiftNotificationOutbox', 'Shift-close letter failed for good', expect.objectContaining({ shiftId: 'shift-1' }));
});

test('without the outbox migration the worker reports unavailable, and the close falls back to the direct send', async () => {
    const client = admin({ claimError: { code: 'PGRST202', message: 'Could not find the function' } });
    expect(await runShiftNotificationWorker({ admin: client as never })).toMatchObject({ claimed: 0, errors: 0, unavailable: true });
    expect(logError).not.toHaveBeenCalled();
    const legacy = jest.fn(async () => undefined);
    await scheduleShiftCloseNotification(client as never, 'shift-1', legacy);
    await new Promise((resolve) => setImmediate(resolve));
    expect(legacy).toHaveBeenCalledTimes(1);
});

test('with the outbox the close sends only its own shift and never the legacy letter', async () => {
    // Nothing is due, so no provider call is attempted from the test.
    const client = admin({ claim: [] });
    const legacy = jest.fn(async () => undefined);
    await scheduleShiftCloseNotification(client as never, 'shift-1', legacy);
    await new Promise((resolve) => setImmediate(resolve));
    expect(client.rpc).toHaveBeenCalledWith('claim_shift_notifications', { p_limit: 1, p_lease_seconds: 90, p_shift_id: 'shift-1' });
    expect(legacy).not.toHaveBeenCalled();
});
