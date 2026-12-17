import { createOutboxStore } from '@/lib/notifications/outboxStore';
import type { OutboxEvent } from '@/lib/notifications/outboxTypes';

const event = { id: 'event', lease_token: 'lease' } as OutboxEvent;
test('reads all 200 immutable recipients as a scalar RPC with lease identity', async () => {
    const rows = Array.from({ length: 200 }, (_, index) => ({ delivery_key: `email:${index}`, payload: { text: 'synthetic' } }));
    const rpc = jest.fn().mockResolvedValue({ data: rows, error: null });
    const from = jest.fn();
    const store = createOutboxStore({ rpc, from } as never);
    expect(await store.deliveries(event)).toBe(rows);
    expect(rpc).toHaveBeenCalledWith('read_booking_notification_deliveries', { p_event_id: 'event', p_lease_token: 'lease' });
    expect(from).not.toHaveBeenCalled();
});

test('claims a bounded wave with every already-seen event excluded', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: [event], error: null });
    const store = createOutboxStore({ rpc } as never);
    expect(await store.claim(['previous'], 2)).toEqual([event]);
    expect(rpc).toHaveBeenCalledWith('claim_booking_notification_batch', { p_limit: 2, p_lease_seconds: 90, p_exclude_ids: ['previous'] });
});

test('lease loss and invalid delivery snapshots cannot report delivery success', async () => {
    const rpc = jest.fn().mockResolvedValueOnce({ data: null, error: { message: 'OUTBOX_LEASE_LOST' } })
        .mockResolvedValueOnce({ data: {}, error: null });
    const store = createOutboxStore({ rpc } as never);
    await expect(store.deliveries(event)).rejects.toThrow('OUTBOX_LEASE_LOST');
    await expect(store.deliveries(event)).rejects.toThrow('OUTBOX_DATABASE_FAILED');
});

test('enqueues due reminders through the bounded service RPC and rejects a malformed count', async () => {
    const rpc = jest.fn().mockResolvedValueOnce({ data: 4, error: null }).mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: null, error: { message: 'permission denied' } });
    const store = createOutboxStore({ rpc } as never);
    expect(await store.enqueueReminders()).toBe(4);
    expect(rpc).toHaveBeenCalledWith('enqueue_booking_reminders', { p_limit: 200 });
    await expect(store.enqueueReminders()).rejects.toThrow('OUTBOX_DATABASE_FAILED');
    await expect(store.enqueueReminders()).rejects.toThrow('OUTBOX_DATABASE_FAILED');
});

test('a day closed over its bookings is asked of the database; an older database has none', async () => {
    const rpc = jest.fn().mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } })
        .mockResolvedValueOnce({ data: null, error: { message: 'permission denied' } });
    const store = createOutboxStore({ rpc } as never);
    const reminder = { ...event, booking_id: 'booking', event_type: 'reminder_2h' } as OutboxEvent;
    expect(await store.bookingDayClosed(reminder)).toBe(true);
    expect(rpc).toHaveBeenCalledWith('booking_day_closed', { p_booking_id: 'booking' });
    expect(await store.bookingDayClosed(reminder)).toBe(false);
    await expect(store.bookingDayClosed(reminder)).rejects.toThrow('OUTBOX_DATABASE_FAILED');
});

test('review requests: reminders and the skip reason go through their service RPCs (docs/REVIEW_REQUESTS.md)', async () => {
    const rpc = jest.fn().mockResolvedValueOnce({ data: 2, error: null }).mockResolvedValueOnce({ data: 'review_exists', error: null })
        .mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: 5, error: null })
        .mockResolvedValueOnce({ data: null, error: { message: 'permission denied' } })
        .mockResolvedValueOnce({ data: '2034-01-02T04:00:00+00:00', error: null }).mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: 7, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'OUTBOX_LEASE_LOST' } });
    const store = createOutboxStore({ rpc } as never);
    const review = { ...event, booking_id: 'booking', event_type: 'review_request' } as OutboxEvent;
    expect(await store.enqueueReviewReminders()).toBe(2);
    expect(rpc).toHaveBeenCalledWith('enqueue_review_reminders', { p_limit: 200 });
    expect(await store.reviewSkipReason(review)).toBe('review_exists');
    expect(rpc).toHaveBeenCalledWith('review_request_skip_reason', { p_booking_id: 'booking', p_event_type: 'review_request' });
    expect(await store.reviewSkipReason(review)).toBeNull();
    await expect(store.reviewSkipReason(review)).rejects.toThrow('OUTBOX_DATABASE_FAILED');
    await expect(store.enqueueReviewReminders()).rejects.toThrow('OUTBOX_DATABASE_FAILED');
    // The quiet-hours deferral of a late claim: the new time, NULL to send now, the lease checked by SQL.
    expect(await store.deferReviewQuietHours(review)).toBe('2034-01-02T04:00:00+00:00');
    expect(rpc).toHaveBeenLastCalledWith('defer_review_request_quiet_hours', { p_event_id: event.id, p_lease_token: event.lease_token });
    expect(await store.deferReviewQuietHours(review)).toBeNull();
    await expect(store.deferReviewQuietHours(review)).rejects.toThrow('OUTBOX_DATABASE_FAILED');
    await expect(store.deferReviewQuietHours(review)).rejects.toThrow('OUTBOX_LEASE_LOST');
});

test('walk-in queue: the skip reason and the claim by id go through their service RPCs (docs/WALK_IN_QUEUE.md)', async () => {
    const claimed = { ...event, event_type: 'queue_called' };
    const rpc = jest.fn().mockResolvedValueOnce({ data: 'queue_state_changed', error: null }).mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: claimed, error: null }).mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: [claimed], error: null });
    const store = createOutboxStore({ rpc } as never);
    expect(await store.queueSkipReason(claimed as OutboxEvent)).toBe('queue_state_changed');
    expect(rpc).toHaveBeenLastCalledWith('walk_in_queue_skip_reason', { p_event_id: event.id });
    expect(await store.queueSkipReason(claimed as OutboxEvent)).toBeNull();
    expect(await store.claimById(event.id)).toEqual(claimed);
    expect(rpc).toHaveBeenLastCalledWith('claim_booking_notification', { p_event_id: event.id, p_lease_seconds: 90 });
    expect(await store.claimById(event.id)).toBeNull();
    await expect(store.claimById(event.id)).rejects.toThrow('OUTBOX_DATABASE_FAILED');
});
