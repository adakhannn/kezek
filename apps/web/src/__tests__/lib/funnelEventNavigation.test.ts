/** @jest-environment jsdom */
import { __resetFunnelQueueForTests, FUNNEL_FLUSH_DELAY_MS, trackFunnelEvent } from '@/lib/funnelEvents';

// Audit A14: the steps of a visit go in one request, kept alive across navigation (keepalive).
const step = (event_type: 'business_view' | 'branch_select' | 'booking_success', extra: Record<string, unknown> = {}) =>
    trackFunnelEvent({ event_type, source: 'public', biz_id: 'biz', session_id: 'anonymous-session', ...extra });
const sentBodies = () => jest.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(init?.body as string) as { events: Array<Record<string, unknown>> });

beforeEach(() => {
    jest.useFakeTimers();
    __resetFunnelQueueForTests();
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
});
afterEach(() => jest.useRealTimers());

it('steps wait for each other and leave in one request with keepalive', async () => {
    await step('business_view');
    await step('branch_select');
    expect(fetch).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(FUNNEL_FLUSH_DELAY_MS);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/api/funnel-events', expect.objectContaining({ method: 'POST', keepalive: true }));
    expect(sentBodies()[0].events.map((event) => event.event_type)).toEqual(['business_view', 'branch_select']);
    expect(sentBodies()[0].events[0]).toMatchObject({ session_id: 'anonymous-session', timestamp: expect.any(String) });
});

it('leaving the page sends what is queued at once', async () => {
    await step('booking_success', { booking_id: 'created-id' });
    window.dispatchEvent(new Event('pagehide'));
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sentBodies()[0].events[0]).toMatchObject({ booking_id: 'created-id' });
    await jest.advanceTimersByTimeAsync(FUNNEL_FLUSH_DELAY_MS);
    expect(fetch).toHaveBeenCalledTimes(1);
});

it('ten steps go at once; a failed send does not throw', async () => {
    jest.mocked(fetch).mockRejectedValueOnce(new TypeError('offline'));
    for (let i = 0; i < 10; i += 1) await step('branch_select');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sentBodies()[0].events).toHaveLength(10);
});
