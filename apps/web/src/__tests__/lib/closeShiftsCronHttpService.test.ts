const store = { start: jest.fn(async () => undefined), finish: jest.fn(async () => undefined) };
// The real tracker with an in-memory receipt store: what the run answers is what gets recorded.
jest.mock('@/lib/cronExecutionTracking', () => {
    const actual = jest.requireActual('@/lib/cronExecutionTracking');
    return { trackCronExecution: jest.fn((job: string, action: () => Promise<Response>) => actual.trackCronExecution(job, action, () => store)) };
});
jest.mock('@/lib/closeShiftsCronService', () => ({
    ...jest.requireActual('@/lib/closeShiftsCronService'),
    runCloseShiftsCron: jest.fn(),
}));

jest.mock('@/lib/supabaseService', () => ({
    getServiceClient: jest.fn(),
}));

import { CLOSE_SHIFTS_BUDGET_MS, CLOSE_SHIFTS_REQUEST_TIMEOUT_MS, CLOSE_SHIFTS_RPC_MAX_MS, runCloseShiftsCron } from '@/lib/closeShiftsCronService';
import { getServiceClient } from '@/lib/supabaseService';

describe('closeShiftsCronHttpService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (getServiceClient as jest.Mock).mockReturnValue({ from: jest.fn(), rpc: jest.fn() });
    });

    test('returns auth error for invalid secret', async () => {
        const { runCloseShiftsCronHttp } = await import('@/lib/closeShiftsCronHttpService');

        const response = await runCloseShiftsCronHttp(
            new Request('http://localhost/api/cron/close-shifts'),
            'test-secret',
        );
        const body = await response.json();

        expect(response.status).toBe(401);
        expect(body.error).toBe('auth');
    });

    test('delegates to close shifts service for authorized request', async () => {
        (runCloseShiftsCron as jest.Mock).mockResolvedValue({
            ok: true,
            data: { ok: true, message: 'done', closed: 1, total: 2 },
        });
        const { runCloseShiftsCronHttp } = await import('@/lib/closeShiftsCronHttpService');

        const response = await runCloseShiftsCronHttp(
            new Request('http://localhost/api/cron/close-shifts', {
                headers: { authorization: 'Bearer test-secret' },
            }),
            'test-secret',
        );
        const body = await response.json();

        expect(runCloseShiftsCron).toHaveBeenCalledWith({
            supabase: expect.any(Object),
        });
        expect(getServiceClient).toHaveBeenCalledWith({ timeoutMs: CLOSE_SHIFTS_REQUEST_TIMEOUT_MS });
        expect(response.status).toBe(200);
        expect(body.data.closed).toBe(1);
        expect(store.finish).toHaveBeenCalledWith(expect.any(String), 'succeeded', 200, '');
    });

    test('the transport deadline sits above the per-call deadline and inside maxDuration', async () => {
        const { maxDuration } = await import('@/app/api/cron/close-shifts/route');
        expect(CLOSE_SHIFTS_REQUEST_TIMEOUT_MS).toBeGreaterThan(CLOSE_SHIFTS_RPC_MAX_MS);
        expect(CLOSE_SHIFTS_BUDGET_MS + CLOSE_SHIFTS_REQUEST_TIMEOUT_MS).toBeLessThanOrEqual(maxDuration * 1000);
    });

    test('a run whose requests timed out is recorded as a failed tick, not left running', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        (runCloseShiftsCron as jest.Mock).mockResolvedValue({
            ok: false, status: 500, error: 'internal', message: 'Failed to read complete overdue shift batch',
        });
        const { runCloseShiftsCronHttp } = await import('@/lib/closeShiftsCronHttpService');

        const response = await runCloseShiftsCronHttp(
            new Request('http://localhost/api/cron/close-shifts', {
                headers: { authorization: 'Bearer test-secret' },
            }),
            'test-secret',
        );

        expect(response.status).toBe(500);
        expect(store.start).toHaveBeenCalledWith(expect.any(String), 'close-shifts');
        expect(store.finish).toHaveBeenCalledWith(expect.any(String), 'failed', 500, 'handler_unsuccessful');
        jest.restoreAllMocks();
    });
});
