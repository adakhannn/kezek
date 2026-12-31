jest.mock('@/lib/log', () => ({ logError: jest.fn(), logWarn: jest.fn(), logDebug: jest.fn() }));
import { logError } from '@/lib/log';
import { runBookingNotificationWorker, sendQueueEventNow } from '@/lib/notifications/outboxWorker';
import { OutboxStoreError } from '@/lib/notifications/outboxStore';
import { ProviderDeliveryError, type OutboxEvent, type StoredDelivery } from '@/lib/notifications/outboxTypes';

const event: OutboxEvent = { id: 'event', booking_id: 'booking', booking_revision: 4, event_type: 'confirm',
    lease_token: 'lease', lease_until: '2035-01-01T00:00:00Z', prepared_at: '2034-01-01T00:00:00Z', attempts: 1 };
const delivery = (channel: StoredDelivery['channel'], status: StoredDelivery['status'] = 'pending'): StoredDelivery => ({
    delivery_key: `${channel}:recipient-hash`, channel, payload: { text: 'immutable' }, status,
    sent_at: status === 'sent' ? '2034-01-01' : null, first_attempt_at: null, last_error_code: null,
});

beforeEach(() => { jest.mocked(logError).mockClear(); });

function setup(deliveries = [delivery('email')]) {
    const store = {
        claim: jest.fn().mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [event]),
        booking: jest.fn().mockResolvedValue({ id: 'booking', status: 'confirmed', notification_revision: 4 }),
        prepare: jest.fn().mockResolvedValue(undefined), deliveries: jest.fn().mockResolvedValue(deliveries),
        begin: jest.fn().mockImplementation(async (_event, key) => {
            const item = deliveries.find(value => value.delivery_key === key)!;
            if (item.status === 'sent') return 'sent';
            item.status = 'sending'; return 'send';
        }),
        receipt: jest.fn().mockImplementation(async (_event, key) => { deliveries.find(value => value.delivery_key === key)!.status = 'sent'; }),
        fail: jest.fn().mockImplementation(async (_event, key, outcome) => { deliveries.find(value => value.delivery_key === key)!.status = outcome === 'retry' ? 'pending' : outcome; }),
        finish: jest.fn().mockResolvedValue(undefined), prune: jest.fn().mockResolvedValue(0),
        enqueueReminders: jest.fn().mockResolvedValue(0),
        bookingDayClosed: jest.fn().mockResolvedValue(false),
        enqueueReviewReminders: jest.fn().mockResolvedValue(0),
        reviewSkipReason: jest.fn().mockResolvedValue(null),
        deferReviewQuietHours: jest.fn().mockResolvedValue(null),
        queueSkipReason: jest.fn().mockResolvedValue(null),
        claimById: jest.fn().mockResolvedValue(null),
        enqueueReturnReminders: jest.fn().mockResolvedValue(0),
        returnReminderCheck: jest.fn().mockResolvedValue({ action: 'send' }),
    };
    const plan = jest.fn().mockResolvedValue([]);
    const send = jest.fn().mockResolvedValue('provider-receipt');
    return { store, plan, send, now: () => 0 };
}

test('partial success is retained; retry only sends unsent recipients and reuses persisted payloads', async () => {
    const deps = setup([delivery('email', 'sent'), delivery('telegram'), delivery('whatsapp')]);
    deps.send.mockRejectedValueOnce(new ProviderDeliveryError('provider_rate_limited', 'retry', 120));
    await runBookingNotificationWorker(deps);
    expect(deps.plan).not.toHaveBeenCalled();
    expect(deps.send).toHaveBeenCalledTimes(2);
    expect(deps.store.receipt).toHaveBeenCalledWith(event, 'whatsapp:recipient-hash', 'provider-receipt');
    expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'retry', 'provider_retry', 120);
    deps.send.mockClear();
    await runBookingNotificationWorker(deps);
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.send.mock.calls[0][1].channel).toBe('telegram');
    expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'sent', '', 0);
});

test('provider success followed by receipt-write loss never becomes a known safe resend', async () => {
    const deps = setup([delivery('telegram')]);
    deps.store.receipt.mockRejectedValueOnce(new Error('DB unavailable'));
    await runBookingNotificationWorker(deps);
    expect(deps.store.fail).not.toHaveBeenCalled();
    expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'retry', 'worker_incomplete', 0);
    deps.store.begin.mockResolvedValueOnce('ambiguous');
    await runBookingNotificationWorker(deps);
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'failed', 'delivery_requires_review', 0);
});

test('non-idempotent uncertainty becomes a visible dead letter while other recipients still succeed', async () => {
    const deps = setup([delivery('telegram'), delivery('email')]);
    deps.send.mockRejectedValueOnce(new ProviderDeliveryError('provider_outcome_unknown', 'ambiguous'));
    await runBookingNotificationWorker(deps);
    expect(deps.store.fail).toHaveBeenCalledWith(event, 'telegram:recipient-hash', 'ambiguous', 'provider_outcome_unknown');
    expect(deps.store.receipt).toHaveBeenCalledWith(event, 'email:recipient-hash', 'provider-receipt');
    expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'failed', 'delivery_requires_review', 0);
});

test('preparation is persisted before delivery starts', async () => {
    const deps = setup(); deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [{ ...event, prepared_at: null }]);
    const prepared = [{ key: 'email:hash', channel: 'email', payload: { text: 'stable' } }];
    deps.plan.mockResolvedValue(prepared);
    await runBookingNotificationWorker(deps);
    expect(deps.store.prepare).toHaveBeenCalledWith(expect.objectContaining({ id: event.id }), prepared);
    expect(deps.store.prepare.mock.invocationCallOrder[0]).toBeLessThan(deps.store.begin.mock.invocationCallOrder[0]);
});

test('participant lookup failure cannot persist an empty successful plan', async () => {
    const deps = setup(); deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [{ ...event, prepared_at: null }]);
    deps.plan.mockRejectedValue(new Error('Lookup unavailable'));
    await runBookingNotificationWorker(deps);
    expect(deps.store.prepare).not.toHaveBeenCalled(); expect(deps.send).not.toHaveBeenCalled();
    expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'retry', 'worker_incomplete', 0);
});

test.each(['before planning', 'immediately before provider call'])('revision change is fenced %s', async stage => {
    const deps = setup();
    if (stage === 'before planning') deps.store.booking.mockResolvedValue({ id: 'booking', status: 'cancelled', notification_revision: 5 });
    else deps.store.begin.mockResolvedValue('obsolete');
    await runBookingNotificationWorker(deps);
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'obsolete', 'booking_revision_changed', 0);
});

test('expired/stolen lease cannot send or acknowledge an event', async () => {
    const deps = setup(); deps.store.begin.mockRejectedValue(new OutboxStoreError('OUTBOX_LEASE_LOST'));
    const result = await runBookingNotificationWorker(deps);
    expect(result.outcomes).toEqual(['lease_lost']); expect(deps.send).not.toHaveBeenCalled(); expect(deps.store.finish).not.toHaveBeenCalled();
});

test('remaining budget defers untouched deliveries without spending a retry attempt', async () => {
    const deps = setup(); const now = jest.fn().mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(40_000);
    await runBookingNotificationWorker({ ...deps, now });
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'continue', 'work_budget_reached', 0);
});

test('sustained fast backlog processes 100 events in bounded waves of two, never 101', async () => {
    const deps = setup();
    const events = Array.from({ length: 120 }, (_, index) => ({ ...event, id: `event-${index}` }));
    deps.store.claim.mockImplementation(async (exclude: string[], limit: number) => events.filter(item => !exclude.includes(item.id)).slice(0, limit));
    deps.store.deliveries.mockImplementation(async () => [delivery('email')]);
    deps.store.begin.mockResolvedValue('send'); deps.store.receipt.mockResolvedValue(undefined);
    let active = 0; let maximum = 0;
    deps.send.mockImplementation(async () => { active++; maximum = Math.max(maximum, active); await Promise.resolve(); active--; return 'receipt'; });
    const result = await runBookingNotificationWorker(deps);
    expect(result.claimed).toBe(100); expect(result.outcomes).toHaveLength(100);
    expect(deps.store.claim).toHaveBeenCalledTimes(50); expect(deps.send).toHaveBeenCalledTimes(100);
    expect(maximum).toBe(2); expect(new Set(deps.send.mock.calls.map(call => call[0])).size).toBe(100);
});

test('time budget stops new waves and preserves claim exclusions for retryable work', async () => {
    const deps = setup(); let clock = 0;
    deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.length ? [] : [event]);
    deps.send.mockImplementation(async () => { clock = 30_000; throw new ProviderDeliveryError('rate_limited', 'retry'); });
    const result = await runBookingNotificationWorker({ ...deps, now: () => clock });
    expect(result.claimed).toBe(1); expect(deps.store.claim).toHaveBeenCalledTimes(1);
    expect(deps.store.prune).toHaveBeenCalledTimes(1);
});

test('a retry or immediate continuation is excluded for the entire invocation', async () => {
    const deps = setup(); deps.send.mockRejectedValue(new ProviderDeliveryError('provider_config_missing', 'retry'));
    const result = await runBookingNotificationWorker(deps);
    expect(result.outcomes).toEqual(['retry']); expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.store.claim).toHaveBeenLastCalledWith([event.id], 2);
});

test('an unexpected processing error is logged with the event id and counted for the cron receipt (R25-13)', async () => {
    const deps = setup(); deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [{ ...event, prepared_at: null }]);
    const cause = new Error('Lookup unavailable');
    deps.plan.mockRejectedValue(cause);
    const result = await runBookingNotificationWorker(deps);
    expect(result.errors).toBe(1);
    expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'retry', 'worker_incomplete', 0);
    expect(logError).toHaveBeenCalledWith('BookingNotificationWorker', 'Outbox event processing failed',
        { eventId: event.id, eventType: 'confirm', attempt: 1, error: cause });
});

test('a clean run and a concurrent obsolete event report no errors', async () => {
    const clean = setup();
    expect((await runBookingNotificationWorker(clean)).errors).toBe(0);
    const raced = setup(); raced.store.deliveries.mockRejectedValue(new OutboxStoreError('OUTBOX_EVENT_OBSOLETE'));
    const result = await runBookingNotificationWorker(raced);
    expect(result.errors).toBe(0);
    expect(raced.store.finish).toHaveBeenLastCalledWith(event, 'obsolete', 'worker_incomplete', 0);
    expect(logError).not.toHaveBeenCalled();
});

test('an unexpected send exception is logged before it becomes an unknown provider outcome', async () => {
    const deps = setup([delivery('telegram')]); const cause = new TypeError('fetch failed');
    deps.send.mockRejectedValueOnce(cause);
    await runBookingNotificationWorker(deps);
    expect(deps.store.fail).toHaveBeenCalledWith(event, 'telegram:recipient-hash', 'ambiguous', 'provider_outcome_unknown');
    expect(logError).toHaveBeenCalledWith('BookingNotificationWorker', 'Delivery send failed with an unexpected error',
        { eventId: event.id, channel: 'telegram', error: cause });
});

test.each(['hold', 'confirm', 'cancel'] as const)('%s about a booking that has already started is closed without sending (R25-15)', async type => {
    const deps = setup();
    const status = type === 'hold' ? 'hold' : type === 'confirm' ? 'confirmed' : 'cancelled';
    deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [{ ...event, event_type: type, prepared_at: null }]);
    deps.store.booking.mockResolvedValue({ id: 'booking', status, notification_revision: 4, start_at: '2034-01-01T10:00:00Z' });
    await runBookingNotificationWorker({ ...deps, now: () => Date.parse('2034-01-01T10:00:00Z') });
    expect(deps.plan).not.toHaveBeenCalled(); expect(deps.send).not.toHaveBeenCalled();
    expect(deps.store.finish).toHaveBeenLastCalledWith(expect.objectContaining({ id: event.id }), 'obsolete', 'booking_in_past', 0);
});

test('a booking that starts later is still notified', async () => {
    const deps = setup();
    deps.store.booking.mockResolvedValue({ id: 'booking', status: 'confirmed', notification_revision: 4, start_at: '2034-01-01T10:00:01Z' });
    await runBookingNotificationWorker({ ...deps, now: () => Date.parse('2034-01-01T10:00:00Z') });
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'sent', '', 0);
});

describe('reminders', () => {
    const reminderEvent = (type: 'reminder_24h' | 'reminder_2h') => ({ ...event, event_type: type, prepared_at: null });
    const start = Date.parse('2034-01-02T10:00:00Z');

    test('every run enqueues due reminders before claiming and reports how many', async () => {
        const deps = setup(); deps.store.enqueueReminders.mockResolvedValue(3);
        const result = await runBookingNotificationWorker(deps);
        expect(result.reminders).toBe(3);
        expect(deps.store.enqueueReminders.mock.invocationCallOrder[0]).toBeLessThan(deps.store.claim.mock.invocationCallOrder[0]);
    });

    test('a failed reminder enqueue is logged and counted but confirmations are still processed', async () => {
        const deps = setup(); const cause = new Error('rpc down');
        deps.store.enqueueReminders.mockRejectedValue(cause);
        const result = await runBookingNotificationWorker(deps);
        expect(result.errors).toBe(1); expect(result.reminders).toBe(0);
        expect(deps.send).toHaveBeenCalledTimes(1);
        expect(logError).toHaveBeenCalledWith('BookingNotificationWorker', 'Booking reminders could not be enqueued', { error: cause });
    });

    test.each([
        ['reminder_24h', start - 20 * 3_600_000],
        ['reminder_2h', start - 90 * 60_000],
    ] as const)('%s of a confirmed booking inside its window is planned and sent', async (type, nowMs) => {
        const deps = setup();
        deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [reminderEvent(type)]);
        deps.store.booking.mockResolvedValue({ id: 'booking', status: 'confirmed', notification_revision: 4, start_at: new Date(start).toISOString() });
        await runBookingNotificationWorker({ ...deps, now: () => nowMs });
        expect(deps.plan).toHaveBeenCalledWith(expect.objectContaining({ id: 'booking' }), type);
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.objectContaining({ event_type: type }), 'sent', '', 0);
    });

    test.each([
        ['cancelled', 4, 'booking_revision_changed'],
        ['confirmed', 5, 'booking_revision_changed'],
    ])('a reminder for a %s booking at revision %s is closed without sending', async (status, revision, code) => {
        const deps = setup();
        deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [reminderEvent('reminder_2h')]);
        deps.store.booking.mockResolvedValue({ id: 'booking', status, notification_revision: revision, start_at: new Date(start).toISOString() });
        await runBookingNotificationWorker({ ...deps, now: () => start - 90 * 60_000 });
        expect(deps.plan).not.toHaveBeenCalled(); expect(deps.send).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'obsolete', code, 0);
    });

    test.each(['reminder_24h', 'reminder_2h'] as const)('%s is not sent while the master does not work that day', async (type) => {
        const deps = setup();
        const queued = reminderEvent(type);
        deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [queued]);
        deps.store.booking.mockResolvedValue({ id: 'booking', status: 'confirmed', notification_revision: 4, start_at: new Date(start).toISOString() });
        deps.store.bookingDayClosed.mockResolvedValue(true);
        await runBookingNotificationWorker({ ...deps, now: () => start - 90 * 60_000 - (type === 'reminder_24h' ? 18 * 3_600_000 : 0) });
        expect(deps.store.bookingDayClosed).toHaveBeenCalledWith(queued);
        expect(deps.plan).not.toHaveBeenCalled();
        expect(deps.send).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(queued, 'obsolete', 'master_day_closed', 0);
    });

    test.each([
        ['reminder_24h', start - 2 * 3_600_000],
        ['reminder_2h', start - 15 * 60_000],
    ] as const)('%s delayed past its window is closed as reminder_window_passed', async (type, nowMs) => {
        const deps = setup();
        deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [reminderEvent(type)]);
        deps.store.booking.mockResolvedValue({ id: 'booking', status: 'confirmed', notification_revision: 4, start_at: new Date(start).toISOString() });
        await runBookingNotificationWorker({ ...deps, now: () => nowMs });
        expect(deps.plan).not.toHaveBeenCalled(); expect(deps.send).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'obsolete', 'reminder_window_passed', 0);
    });
});

describe('a prepared message to someone who left the team meanwhile (B-023)', () => {
    test('is not sent; the others get theirs and the event is over', async () => {
        const deps = setup([delivery('telegram'), delivery('email')]);
        deps.store.begin.mockResolvedValueOnce('recipient_gone');
        await runBookingNotificationWorker(deps);
        expect(deps.send).toHaveBeenCalledTimes(1);
        expect(deps.send).toHaveBeenCalledWith('event', expect.objectContaining({ channel: 'email' }));
        expect(deps.plan).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'obsolete', 'recipient_gone', 0);
    });
});

describe('an address that is gone: a removed app install, a blocked bot', () => {
    const CLOSED = [['push', 'push_device_not_registered'], ['telegram', 'telegram_chat_closed']] as const;
    /** The address of `channel` is closed; every other message is taken. */
    const closed = (channel: string, code: string) => async (_id: string, item: StoredDelivery) => {
        if (item.channel === channel) throw new ProviderDeliveryError(code, 'failed');
        return `${item.channel}-receipt`;
    };

    // The database takes «sent» only when every message went out (OUTBOX_DELIVERIES_PENDING, B-133): the event used to be tried eight times and to end failed.
    test.each(CLOSED)('%s %s fails that delivery only; when nothing else reaches the person, the event is over and not red', async (channel, code) => {
        const deps = setup([delivery('email'), delivery(channel)]);
        deps.send.mockImplementation(closed(channel, code));
        // The second plan finds the message that is there already, and nothing new.
        deps.plan.mockResolvedValue([{ key: 'email:recipient-hash', channel: 'email', payload: {} }]);
        await runBookingNotificationWorker(deps);
        expect(deps.plan).toHaveBeenCalledTimes(1);
        expect(deps.send).toHaveBeenCalledTimes(2);
        expect(deps.store.fail).toHaveBeenCalledWith(event, `${channel}:recipient-hash`, 'failed', code);
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'obsolete', 'recipient_gone', 0);
    });

    test.each(CLOSED)('%s %s: a second plan takes the next channel, and its receipt closes the message it stands in for', async (channel, code) => {
        const deps = setup([delivery(channel)]);
        deps.send.mockImplementation(closed(channel, code));
        const letter = { key: 'email:other-hash', channel: 'email' as const, payload: { to: ['a@example.invalid'] } };
        deps.plan.mockResolvedValue([letter]);
        await runBookingNotificationWorker(deps);
        expect(deps.send).toHaveBeenLastCalledWith('event', expect.objectContaining({ delivery_key: letter.key, channel: 'email', payload: letter.payload }));
        expect(deps.store.receipt).toHaveBeenCalledWith(event, `${channel}:recipient-hash`, 'email:email-receipt');
        expect(deps.store.fail).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'sent', '', 0);
    });

    test('two addresses close in one event: the letter that already went out in place of the first is not sent again', async () => {
        const deps = setup([delivery('telegram'), { ...delivery('telegram'), delivery_key: 'telegram:second' }]);
        deps.send.mockImplementation(closed('telegram', 'telegram_chat_closed'));
        deps.plan.mockResolvedValue([{ key: 'email:one', channel: 'email', payload: {} }]);
        await runBookingNotificationWorker(deps);
        expect(deps.send.mock.calls.map(([, item]) => item.delivery_key)).toEqual(['telegram:recipient-hash', 'email:one', 'telegram:second']);
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'obsolete', 'recipient_gone', 0);
    });

    /** One person: Telegram, else every install, else the letter, without the addresses that turned out to be closed. */
    const person = (installs: string[], rest = ['email:own']) => {
        const shut = new Set<string>();
        const deps = setup([delivery('telegram')]);
        deps.plan.mockImplementation(async () => {
            const left = installs.filter((key) => !shut.has(key));
            return (left.length ? left : rest).map((key) => ({ key, channel: key.split(':')[0], payload: {} }));
        });
        const answers: Record<string, () => string> = {};
        deps.send.mockImplementation(async (_id: string, { delivery_key, channel }: StoredDelivery) => {
            if (channel === 'telegram') throw new ProviderDeliveryError('telegram_chat_closed', 'failed');
            if (answers[delivery_key]) return answers[delivery_key]();
            if (delivery_key.includes('old')) { shut.add(delivery_key); throw new ProviderDeliveryError('push_device_not_registered', 'failed'); }
            return 'id';
        });
        const reached = () => deps.send.mock.calls.map(([, item]) => item.delivery_key).filter((key) => !key.startsWith('telegram:'));
        return { deps, answers, reached };
    };
    const refuse = (code: string, outcome: 'retry' | 'failed' | 'ambiguous', seconds = 0) => () => { throw new ProviderDeliveryError(code, outcome, seconds); };

    test.each([
        ['the app is deleted too: the letter goes', ['push:old'], ['push:old', 'email:own'], 'email:id'],
        ['an old phone stands before the one in use', ['push:old', 'push:new'], ['push:old', 'push:new'], 'push:id'],
        ['an old phone stands after the one in use', ['push:new', 'push:old'], ['push:new', 'push:old'], 'push:id'],
        ['two phones, both long gone: the letter goes', ['push:old', 'push:old-2'], ['push:old', 'push:old-2', 'email:own'], 'email:id'],
    ])('the bot is blocked and %s', async (_name, installs, tried, receipt) => {
        const { deps, reached } = person(installs);
        await runBookingNotificationWorker(deps);
        expect(reached()).toEqual(tried);
        expect(deps.store.receipt).toHaveBeenCalledWith(event, 'telegram:recipient-hash', receipt);
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'sent', '', 0);
    });

    test('WhatsApp beside a letter that is asked to wait: nothing goes out until the letter can, so nobody reads the same message eight times', async () => {
        const { deps, answers, reached } = person([], ['whatsapp:own', 'email:own']);
        answers['email:own'] = refuse('provider_rate_limited', 'retry', 60);
        for (let run = 0; run < 3; run++) await runBookingNotificationWorker(deps);
        expect(reached()).toEqual(['email:own', 'email:own', 'email:own']);
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'retry', 'provider_retry', 60);
        delete answers['email:own'];
        await runBookingNotificationWorker(deps);
        await runBookingNotificationWorker(deps);
        expect(reached().slice(3)).toEqual(['email:own', 'whatsapp:own']);
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'sent', '', 0);
    });

    test('one of two next channels is enough: refused for good or busy after the first has gone out, it is not a failure', async () => {
        for (const [key, answer, receipt] of [['email:own', refuse('provider_http_422', 'failed'), 'whatsapp:id'], ['whatsapp:own', refuse('provider_rate_limited', 'retry', 60), 'email:id']] as const) {
            const { deps, answers, reached } = person([], ['whatsapp:own', 'email:own']);
            answers[key] = answer;
            await runBookingNotificationWorker(deps);
            expect(reached()).toEqual(['email:own', 'whatsapp:own']);
            expect(deps.store.receipt).toHaveBeenCalledWith(event, 'telegram:recipient-hash', receipt);
            expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'sent', '', 0);
        }
    });

    test('no time is left for another provider: the message waits for the next run, whole', async () => {
        const { deps, reached } = person([]);
        const slow = deps.send.getMockImplementation()!;
        let clock = 0;
        deps.now = () => clock;
        deps.send.mockImplementation(async (id: string, item: StoredDelivery) => { clock += 26_000; return slow(id, item); });
        await runBookingNotificationWorker(deps);
        expect(reached()).toEqual([]);
        expect(deps.store.fail).toHaveBeenCalledWith(event, 'telegram:recipient-hash', 'retry', 'work_budget_reached');
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'retry', 'provider_retry', 0);
    });

    test('the next channel is busy or could not be found out: the message is tried again later; refused: the event needs a look, as with any message', async () => {
        const letter = { key: 'email:other-hash', channel: 'email', payload: {} };
        const run = async (second: () => Promise<string>, plan = async () => [letter]) => {
            const deps = setup([delivery('telegram')]);
            deps.plan.mockImplementation(plan);
            deps.send.mockImplementation(async (_id: string, item: StoredDelivery) => item.channel === 'telegram' ? closed('telegram', 'telegram_chat_closed')('', item) : second());
            await runBookingNotificationWorker(deps);
            return deps.store;
        };
        const busy = await run(async () => { throw new ProviderDeliveryError('provider_rate_limited', 'retry', 60); });
        expect(busy.fail).toHaveBeenCalledWith(event, 'telegram:recipient-hash', 'retry', 'provider_rate_limited');
        expect(busy.finish).toHaveBeenLastCalledWith(event, 'retry', 'provider_retry', 60);
        expect(logError).not.toHaveBeenCalled();
        const offline = await run(async () => 'never', async () => { throw new Error('offline'); });
        expect(offline.fail).toHaveBeenCalledWith(event, 'telegram:recipient-hash', 'retry', 'next_channel_not_planned');
        expect(offline.finish).toHaveBeenLastCalledWith(event, 'retry', 'provider_retry', 0);
        const refused = await run(async () => { throw new ProviderDeliveryError('provider_http_403', 'failed'); });
        expect(refused.fail).toHaveBeenCalledWith(event, 'telegram:recipient-hash', 'failed', 'provider_http_403');
        expect(refused.finish).toHaveBeenLastCalledWith(event, 'failed', 'delivery_requires_review', 0);
        expect(jest.mocked(logError).mock.calls.map(([, message]) => message)).toEqual(Array(2).fill('No other channel took the place of a closed one'));
        expect(logError).toHaveBeenLastCalledWith('BookingNotificationWorker', expect.any(String), expect.objectContaining({ eventId: 'event', channel: 'telegram' }));
    });

    test('a later run does not turn the event failed because of that stored delivery, but other failures still do', async () => {
        const gone = { ...delivery('push', 'failed'), last_error_code: 'push_device_not_registered' };
        const left = { ...delivery('email', 'failed'), last_error_code: 'recipient_access_lost' };
        let deps = setup([gone, left, delivery('telegram')]);
        await runBookingNotificationWorker(deps);
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'obsolete', 'recipient_gone', 0);
        // Meta took this one and refused it afterwards: the number has no WhatsApp, the queue is in order.
        deps = setup([{ ...delivery('whatsapp', 'failed'), sent_at: '2034-01-01', last_error_code: 'whatsapp_131026' }, delivery('email')]);
        await runBookingNotificationWorker(deps);
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'sent', '', 0);
        deps = setup([{ ...delivery('push', 'failed'), last_error_code: 'push_InvalidCredentials' }]);
        await runBookingNotificationWorker(deps);
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'failed', 'delivery_requires_review', 0);
    });
});

describe('review requests (docs/REVIEW_REQUESTS.md)', () => {
    const reviewEvent = (type: 'review_request' | 'review_reminder', prepared_at: string | null = null) => ({ ...event, event_type: type, prepared_at });
    const paidBooking = { id: 'booking', status: 'paid', notification_revision: 4, start_at: '2034-01-01T08:00:00Z', end_at: '2034-01-01T09:00:00Z' };
    const after = Date.parse('2034-01-01T11:00:00Z');
    const claimOnce = (deps: ReturnType<typeof setup>, value: OutboxEvent) =>
        deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [value]);

    test('every run enqueues review reminders and reports how many; a failure is counted, not thrown', async () => {
        let deps = setup(); deps.store.enqueueReviewReminders.mockResolvedValue(2);
        expect((await runBookingNotificationWorker(deps)).reviewReminders).toBe(2);
        deps = setup(); const cause = new Error('rpc down');
        deps.store.enqueueReviewReminders.mockRejectedValue(cause);
        const result = await runBookingNotificationWorker(deps);
        expect(result).toMatchObject({ errors: 1, reviewReminders: 0 });
        expect(deps.send).toHaveBeenCalledTimes(1);
        expect(logError).toHaveBeenCalledWith('BookingNotificationWorker', 'Review reminders could not be enqueued', { error: cause });
    });

    test.each(['review_request', 'review_reminder'] as const)('a %s of a paid visit that already started is checked, planned and sent', async (type) => {
        const deps = setup(); claimOnce(deps, reviewEvent(type));
        deps.store.booking.mockResolvedValue(paidBooking);
        const planned = [{ key: 'push:hash', channel: 'push', payload: { data: { type: 'review_request' } } }];
        deps.plan.mockResolvedValue(planned);
        await runBookingNotificationWorker({ ...deps, now: () => after });
        expect(deps.store.reviewSkipReason).toHaveBeenCalledWith(expect.objectContaining({ event_type: type }));
        expect(deps.plan).toHaveBeenCalledWith(expect.objectContaining({ id: 'booking' }), type);
        expect(deps.store.prepare).toHaveBeenCalledWith(expect.anything(), planned);
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.objectContaining({ event_type: type }), 'sent', '', 0);
    });

    test.each([null, '2034-01-01T10:00:00Z'])('a request claimed in the quiet hours (prepared_at %s) goes back to pending without being sent', async (prepared) => {
        const deps = setup([delivery('telegram')]); claimOnce(deps, reviewEvent('review_request', prepared));
        deps.store.booking.mockResolvedValue(paidBooking);
        deps.store.deferReviewQuietHours.mockResolvedValue('2034-01-02T04:00:00Z');
        const result = await runBookingNotificationWorker({ ...deps, now: () => after });
        expect(result.outcomes).toEqual(['continue']);
        expect(deps.store.deferReviewQuietHours).toHaveBeenCalledWith(expect.objectContaining({ event_type: 'review_request' }));
        expect(deps.store.reviewSkipReason).not.toHaveBeenCalled(); expect(deps.plan).not.toHaveBeenCalled();
        expect(deps.send).not.toHaveBeenCalled(); expect(deps.store.finish).not.toHaveBeenCalled();
    });

    test('booking events never ask for the quiet hours', async () => {
        const deps = setup([delivery('telegram')]);
        await runBookingNotificationWorker(deps);
        expect(deps.store.deferReviewQuietHours).not.toHaveBeenCalled();
    });

    test('a skip reason from the database closes the event without planning', async () => {
        const deps = setup(); claimOnce(deps, reviewEvent('review_request'));
        deps.store.booking.mockResolvedValue(paidBooking);
        deps.store.reviewSkipReason.mockResolvedValue('review_exists');
        await runBookingNotificationWorker({ ...deps, now: () => after });
        expect(deps.plan).not.toHaveBeenCalled(); expect(deps.send).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'obsolete', 'review_exists', 0);
    });

    test('no channel to the client: obsolete no_channel, nothing prepared, so it does not count as asked', async () => {
        const deps = setup(); claimOnce(deps, reviewEvent('review_request'));
        deps.store.booking.mockResolvedValue(paidBooking);
        await runBookingNotificationWorker({ ...deps, now: () => after });
        expect(deps.store.prepare).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'obsolete', 'no_channel', 0);
    });

    test.each([
        ['cancelled', 4, 'booking_revision_changed'],
        ['confirmed', 4, 'booking_revision_changed'],
        ['paid', 5, 'booking_revision_changed'],
    ])('a request for a %s booking at revision %s is closed without asking the database', async (status, revision, code) => {
        const deps = setup(); claimOnce(deps, reviewEvent('review_request'));
        deps.store.booking.mockResolvedValue({ ...paidBooking, status, notification_revision: revision });
        await runBookingNotificationWorker({ ...deps, now: () => after });
        expect(deps.store.reviewSkipReason).not.toHaveBeenCalled(); expect(deps.plan).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'obsolete', code, 0);
    });

    test('a prepared request is retried from its stored deliveries without a new check or plan', async () => {
        const deps = setup([delivery('telegram')]); claimOnce(deps, reviewEvent('review_request', '2034-01-01T10:00:00Z'));
        deps.store.booking.mockResolvedValue(paidBooking);
        await runBookingNotificationWorker({ ...deps, now: () => after });
        expect(deps.store.reviewSkipReason).not.toHaveBeenCalled(); expect(deps.plan).not.toHaveBeenCalled();
        expect(deps.send).toHaveBeenCalledTimes(1);
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'sent', '', 0);
    });
});

describe('walk-in queue messages (docs/WALK_IN_QUEUE.md §7)', () => {
    const queueEvent = (type: 'queue_called' | 'queue_next' | 'queue_closed' | 'queue_joined', prepared_at: string | null = null): OutboxEvent =>
        ({ ...event, event_type: type, prepared_at });
    // The visit's time has come (the call moves the booking to now) and the revision moved on with a pull-forward.
    const started = { id: 'booking', status: 'confirmed', notification_revision: 9, start_at: '2034-01-01T08:00:00Z', end_at: '2034-01-01T08:30:00Z' };
    const now = () => Date.parse('2034-01-01T08:05:00Z');
    const claimOnce = (deps: ReturnType<typeof setup>, value: OutboxEvent) =>
        deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [value]);

    test('«Мастер готов» about a visit that starts now is planned and sent; no started-visit or revision rule', async () => {
        const deps = setup([]); claimOnce(deps, queueEvent('queue_called'));
        deps.store.booking.mockResolvedValue(started);
        const planned = [{ key: 'push:hash', channel: 'push', payload: { data: { type: 'queue' } } }];
        deps.plan.mockResolvedValue(planned);
        await runBookingNotificationWorker({ ...deps, now });
        expect(deps.store.queueSkipReason).toHaveBeenCalledWith(expect.objectContaining({ event_type: 'queue_called' }));
        expect(deps.plan).toHaveBeenCalledWith(expect.objectContaining({ id: 'booking' }), 'queue_called');
        expect(deps.store.prepare).toHaveBeenCalledWith(expect.anything(), planned);
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.objectContaining({ event_type: 'queue_called' }), 'sent', '', 0);
    });

    test('a ticket no longer in the state of the message closes the event, even when prepared', async () => {
        const deps = setup([delivery('telegram')]); claimOnce(deps, queueEvent('queue_next', '2034-01-01T08:00:00Z'));
        deps.store.booking.mockResolvedValue(started);
        deps.store.queueSkipReason.mockResolvedValue('queue_state_changed');
        await runBookingNotificationWorker({ ...deps, now });
        expect(deps.send).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'obsolete', 'queue_state_changed', 0);
    });

    test('nobody to tell (a desk ticket without an account): obsolete no_channel', async () => {
        const deps = setup([]); claimOnce(deps, queueEvent('queue_closed'));
        deps.store.booking.mockResolvedValue({ ...started, status: 'cancelled' });
        await runBookingNotificationWorker({ ...deps, now });
        expect(deps.store.prepare).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(expect.anything(), 'obsolete', 'no_channel', 0);
    });

    test('booking events never ask the queue', async () => {
        const deps = setup([delivery('telegram')]);
        await runBookingNotificationWorker(deps);
        expect(deps.store.queueSkipReason).not.toHaveBeenCalled();
    });

    test('the immediate send claims the event by id and delivers it like the cron run', async () => {
        const deps = setup([delivery('push')]);
        deps.store.claimById.mockResolvedValue(queueEvent('queue_called', '2034-01-01T08:00:00Z'));
        deps.store.booking.mockResolvedValue(started);
        expect(await sendQueueEventNow({ ...deps, now }, 'event')).toBe('sent');
        expect(deps.store.claimById).toHaveBeenCalledWith('event');
        expect(deps.send).toHaveBeenCalledTimes(1);
    });

    test('an event the cron already took is left to it', async () => {
        const deps = setup();
        expect(await sendQueueEventNow(deps, 'event')).toBe('not_claimed');
        expect(deps.store.booking).not.toHaveBeenCalled();
    });

    test('a claim of another event or type is refused', async () => {
        const deps = setup();
        for (const claimed of [{ ...event, event_type: 'reminder_2h' as const }, { ...event, id: 'another' }]) {
            deps.store.claimById.mockResolvedValue(claimed);
            await expect(sendQueueEventNow(deps, 'event')).rejects.toThrow('OUTBOX_INVALID_CLAIM');
        }
        expect(deps.store.booking).not.toHaveBeenCalled();
    });

    test('a booking the business moved: its confirmation goes at once', async () => {
        const deps = setup([delivery('push')]);
        deps.store.claimById.mockResolvedValue(event);
        expect(await sendQueueEventNow(deps, 'event')).toBe('sent');
        expect(deps.send).toHaveBeenCalledTimes(1);
        expect(deps.store.finish).toHaveBeenLastCalledWith(event, 'sent', '', 0);
    });
});

describe('«Не смогу принять» (docs/BOOKING_CANCELLATION.md)', () => {
    const asked: OutboxEvent = { ...event, event_type: 'cancel_request', prepared_at: null };
    const visit = { id: 'booking', status: 'confirmed', notification_revision: 4, start_at: '2034-01-02T08:00:00Z', end_at: '2034-01-02T09:00:00Z' };
    const now = () => Date.parse('2034-01-01T08:00:00Z');

    test('planned from the request of this very event, and sent at once', async () => {
        const deps = setup([delivery('push')]);
        deps.store.claimById.mockResolvedValue(asked);
        deps.store.booking.mockResolvedValue(visit);
        deps.plan.mockResolvedValue([{ key: 'push:hash', channel: 'push', payload: {} }]);
        expect(await sendQueueEventNow({ ...deps, now }, 'event')).toBe('sent');
        expect(deps.plan).toHaveBeenCalledWith(visit, 'cancel_request', { eventId: 'event' });
        expect(deps.store.queueSkipReason).not.toHaveBeenCalled();
    });

    test.each([
        ['nobody to tell, or settled meanwhile', visit, 'no_channel'],
        ['a cancelled booking', { ...visit, status: 'cancelled' }, 'booking_revision_changed'],
        ['a moved booking: its request is closed, the planner has nobody to tell', { ...visit, notification_revision: 5 }, 'no_channel'],
        ['a visit that has started', { ...visit, start_at: '2034-01-01T07:00:00Z' }, 'booking_in_past'],
    ])('%s: closed without a message', async (_what, booking, code) => {
        const deps = setup([]);
        deps.store.claimById.mockResolvedValue(asked);
        deps.store.booking.mockResolvedValue(booking);
        expect(await sendQueueEventNow({ ...deps, now }, 'event')).toBe('obsolete');
        expect(deps.send).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(asked, 'obsolete', code, 0);
    });

    test.each(['cancel_request', 'cancel_request_declined'] as const)('%s: confirmed between the claim and the read, still sent', async (type) => {
        const deps = setup([delivery('push')]);
        const claimed = { ...asked, event_type: type };
        deps.store.claimById.mockResolvedValue(claimed);
        deps.store.booking.mockResolvedValue({ ...visit, notification_revision: 5 });
        deps.plan.mockResolvedValue([{ key: 'push:hash', channel: 'push', payload: {} }]);
        expect(await sendQueueEventNow({ ...deps, now }, 'event')).toBe('sent');
        expect(deps.send).toHaveBeenCalledTimes(1);
        expect(deps.store.finish).toHaveBeenLastCalledWith(claimed, 'sent', '', 0);
    });

    test('moved between the plan and its save: the database refuses, nothing is sent', async () => {
        const deps = setup([delivery('push')]);
        deps.store.claimById.mockResolvedValue(asked);
        deps.store.booking.mockResolvedValue(visit);
        deps.plan.mockResolvedValue([{ key: 'push:hash', channel: 'push', payload: {} }]);
        deps.store.prepare.mockRejectedValue(new OutboxStoreError('OUTBOX_EVENT_OBSOLETE'));
        expect(await sendQueueEventNow({ ...deps, now }, 'event')).toBe('obsolete');
        expect(deps.send).not.toHaveBeenCalled();
    });
});

describe('return reminders (docs/RETURN_REMINDERS.md)', () => {
    const returnEvent: OutboxEvent = { ...event, event_type: 'return_reminder', prepared_at: null };
    const paidBooking = { id: 'booking', status: 'paid', notification_revision: 4, start_at: '2034-01-01T08:00:00Z', end_at: '2034-01-01T09:00:00Z' };
    const later = Date.parse('2034-02-01T05:00:00Z');
    const term = { action: 'send' as const, dueOn: '2034-01-29', days: 28, serviceId: 'service', elapsedDays: 31 };
    const claimReturn = (deps: ReturnType<typeof setup>) => {
        deps.store.claim.mockImplementation(async (exclude: string[]) => exclude.includes(event.id) ? [] : [returnEvent]);
        deps.store.booking.mockResolvedValue(paidBooking);
    };
    const enabled = (deps: ReturnType<typeof setup>, whatsapp = false) => ({ ...deps, now: () => later, returnRemindersEnabled: () => true, returnReminderWhatsApp: () => whatsapp });

    test('the flag off: nothing is enqueued and a claimed event ends as feature_disabled without a check', async () => {
        const deps = setup(); claimReturn(deps);
        const result = await runBookingNotificationWorker({ ...deps, now: () => later });
        expect(deps.store.enqueueReturnReminders).not.toHaveBeenCalled();
        expect(result.returnReminders).toBe(0);
        expect(deps.store.returnReminderCheck).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(returnEvent, 'obsolete', 'feature_disabled', 0);
    });

    test('the flag on: enqueued with the WhatsApp switch and counted; a failure is counted, not thrown', async () => {
        let deps = setup(); deps.store.enqueueReturnReminders.mockResolvedValue(3);
        expect((await runBookingNotificationWorker(enabled(deps, true))).returnReminders).toBe(3);
        expect(deps.store.enqueueReturnReminders).toHaveBeenCalledWith(true);
        deps = setup(); const cause = new Error('rpc down');
        deps.store.enqueueReturnReminders.mockRejectedValue(cause);
        expect(await runBookingNotificationWorker(enabled(deps))).toMatchObject({ errors: 1, returnReminders: 0 });
        expect(logError).toHaveBeenCalledWith('BookingNotificationWorker', 'Return reminders could not be enqueued', { error: cause });
    });

    test('send: a past visit is not booking_in_past; the term goes to the planner and the plan is sent', async () => {
        const deps = setup([delivery('push')]); claimReturn(deps);
        deps.store.returnReminderCheck.mockResolvedValue(term);
        const planned = [{ key: 'push:hash', channel: 'push', payload: { data: { type: 'return_reminder' } } }];
        deps.plan.mockResolvedValue(planned);
        await runBookingNotificationWorker(enabled(deps));
        expect(deps.plan).toHaveBeenCalledWith(expect.objectContaining({ id: 'booking' }), 'return_reminder', { returnReminder: term });
        expect(deps.store.prepare).toHaveBeenCalledWith(returnEvent, planned);
        expect(deps.store.finish).toHaveBeenLastCalledWith(returnEvent, 'sent', '', 0);
    });

    test('defer (quiet hours, a longer term, a throttle) → continue: no plan, no send, no finish', async () => {
        const deps = setup([delivery('push')]); claimReturn(deps);
        deps.store.returnReminderCheck.mockResolvedValue({ action: 'defer' });
        const result = await runBookingNotificationWorker(enabled(deps));
        expect(result.outcomes).toEqual(['continue']);
        expect(deps.plan).not.toHaveBeenCalled(); expect(deps.send).not.toHaveBeenCalled(); expect(deps.store.finish).not.toHaveBeenCalled();
    });

    test('skip → obsolete with the reason from the database', async () => {
        const deps = setup(); claimReturn(deps);
        deps.store.returnReminderCheck.mockResolvedValue({ action: 'skip', reason: 'future_booking' });
        await runBookingNotificationWorker(enabled(deps));
        expect(deps.plan).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(returnEvent, 'obsolete', 'future_booking', 0);
    });

    test('no channel → obsolete no_channel, nothing prepared', async () => {
        const deps = setup(); claimReturn(deps);
        deps.store.returnReminderCheck.mockResolvedValue(term);
        await runBookingNotificationWorker(enabled(deps));
        expect(deps.store.prepare).not.toHaveBeenCalled();
        expect(deps.store.finish).toHaveBeenLastCalledWith(returnEvent, 'obsolete', 'no_channel', 0);
    });

    test('the anchor visit is no longer done → obsolete before the check', async () => {
        const deps = setup(); claimReturn(deps);
        deps.store.booking.mockResolvedValue({ ...paidBooking, status: 'cancelled' });
        await runBookingNotificationWorker(enabled(deps));
        expect(deps.store.returnReminderCheck).not.toHaveBeenCalled();
        expect(deps.send).not.toHaveBeenCalled();
    });

    test('booking events never run the return reminder check', async () => {
        const deps = setup([delivery('telegram')]);
        await runBookingNotificationWorker(enabled(deps));
        expect(deps.store.returnReminderCheck).not.toHaveBeenCalled();
    });
});
