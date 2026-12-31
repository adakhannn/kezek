jest.mock('@/lib/cronExecutionHealth', () => ({ readCronExecutionHealth: jest.fn().mockResolvedValue([]) }));
jest.mock('@/lib/cronExecutionTracking', () => ({ trackCronExecution: jest.fn((_job: string, action: () => Promise<Response>) => action()) }));
jest.mock('@/lib/aiSpending', () => ({ tellAboutAiSpending: jest.fn(async () => 'failed') }));
jest.mock('@/lib/alerts', () => ({
  sendAlertEmail: jest.fn(),
}));

jest.mock('@/lib/healthCheckAlertsCronService', () => ({
  runHealthCheckAlerts: jest.fn(),
}));

jest.mock('@/lib/log', () => ({
  logDebug: jest.fn(),
}));

jest.mock('@/lib/supabaseService', () => ({
  getServiceClient: jest.fn(),
}));

import { tellAboutAiSpending } from '@/lib/aiSpending';
import { runHealthCheckAlerts } from '@/lib/healthCheckAlertsCronService';
import { getServiceClient } from '@/lib/supabaseService';

describe('healthCheckAlertsCronHttpService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CRON_SECRET = 'test-secret';
    (getServiceClient as jest.Mock).mockReturnValue({ from: jest.fn(), rpc: jest.fn((name: string) => ({
      abortSignal: async () => ({ data: name === 'database_size_health' ? { bytes: 1024 * 1024, largest: [] } : null, error: null }),
    })) });
  });

  test('returns auth error for invalid secret', async () => {
    const { runHealthCheckAlertsCronHttp } = await import('@/lib/healthCheckAlertsCronHttpService');

    const response = await runHealthCheckAlertsCronHttp(
      new Request('http://localhost/api/cron/health-check-alerts'),
    );
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error).toBe('auth');
    expect(tellAboutAiSpending).not.toHaveBeenCalled();
  });

  test('delegates to health-check cron service for authorized request', async () => {
    (runHealthCheckAlerts as jest.Mock).mockResolvedValue({
      ok: true,
      data: {
        healthCheck: { ok: true, alerts: [], checks: {} },
        alertSent: false,
      },
    });
    const { runHealthCheckAlertsCronHttp } = await import('@/lib/healthCheckAlertsCronHttpService');

    const response = await runHealthCheckAlertsCronHttp(
      new Request('http://localhost/api/cron/health-check-alerts', {
        headers: { authorization: 'Bearer test-secret' },
      }),
    );
    const body = await response.json();

    expect(runHealthCheckAlerts).toHaveBeenCalledWith(expect.objectContaining({ database: expect.objectContaining({ ok: true, sizeMb: 1 }) }));
    // The bill of the AI is looked at every day too; that it could not be told hides nothing of the health check.
    expect(tellAboutAiSpending).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(body.data.alertSent).toBe(false);
    // The site comes first: a slow Telegram must not eat the time of its alarm.
    expect(jest.mocked(runHealthCheckAlerts).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(tellAboutAiSpending).mock.invocationCallOrder[0]);
  });

  test('a health check that refused, or broke, does not keep the bill of the AI from being told', async () => {
    const { runHealthCheckAlertsCronHttp } = await import('@/lib/healthCheckAlertsCronHttpService');
    const request = () => new Request('http://localhost/api/cron/health-check-alerts', { headers: { authorization: 'Bearer test-secret' } });
    (runHealthCheckAlerts as jest.Mock).mockResolvedValue({ ok: false, message: 'HEALTH_CHECK_FAILED', status: 500 });
    expect((await runHealthCheckAlertsCronHttp(request())).status).toBe(500);
    expect(tellAboutAiSpending).toHaveBeenCalledTimes(1);
    // Its error still reaches the route, which reports it.
    (runHealthCheckAlerts as jest.Mock).mockRejectedValue(new Error('down'));
    await expect(runHealthCheckAlertsCronHttp(request())).rejects.toThrow('down');
    expect(tellAboutAiSpending).toHaveBeenCalledTimes(2);
  });
});
