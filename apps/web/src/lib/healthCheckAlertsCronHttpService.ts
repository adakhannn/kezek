import { NextResponse } from 'next/server';


import { tellAboutAiSpending } from '@/lib/aiSpending';
import { sendAlertEmail } from '@/lib/alerts';
import { createErrorResponse, createSuccessResponse } from '@/lib/apiErrorHandler';
import { readBackgroundQueueHealth } from '@/lib/backgroundQueueHealth';
import { isAuthorizedCronRequest } from '@/lib/cronAuthorization';
import { readCronExecutionHealth } from '@/lib/cronExecutionHealth';
import { trackCronExecution } from '@/lib/cronExecutionTracking';
import { readDatabaseSizeHealth } from '@/lib/databaseSizeHealth';
import { runHealthCheckAlerts } from '@/lib/healthCheckAlertsCronService';
import { logDebug } from '@/lib/log';

export async function runHealthCheckAlertsCronHttp(req: Request): Promise<NextResponse> {
  if (!isAuthorizedCronRequest(req, process.env.CRON_SECRET || process.env.VERCEL_CRON_SECRET)) {
    return createErrorResponse('auth', 'Не авторизован', undefined, 401);
  }

    return trackCronExecution('health-check-alerts', async () => {

  logDebug('HealthCheckAlerts', 'Starting health check...');

  const { getServiceClient } = await import('@/lib/supabaseService');
  const { formatInTimeZone } = await import('date-fns-tz');
  const { TZ } = await import('@/lib/time');

  const admin = getServiceClient();
  let result: Awaited<ReturnType<typeof runHealthCheckAlerts>>;
  try {
    const [cronStatuses, queueStatuses, database] = await Promise.all([
      readCronExecutionHealth(admin), readBackgroundQueueHealth(admin), readDatabaseSizeHealth(admin),
    ]);
    result = await runHealthCheckAlerts({
      admin,
      cronStatuses,
      queueStatuses,
      database,
      formatDate: formatInTimeZone,
      tz: TZ,
      now: new Date(),
      sendAlertEmail,
    });
  } finally {
    // The bill of the AI goes to the super administrators themselves: after the health of the site, so that it cannot hold that up, and whatever came of it.
    // It never throws.
    await tellAboutAiSpending(admin);
  }

  if (!result.ok) {
    return createErrorResponse(result.error, result.message, result.details, result.status);
  }

  return createSuccessResponse(result.data);
    });
}
