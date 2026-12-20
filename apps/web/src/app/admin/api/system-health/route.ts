import { formatInTimeZone } from 'date-fns-tz';

import { requireCurrentSuperAdmin } from '@/lib/adminHttpAccess';
import { withErrorHandler, createSuccessResponse } from '@/lib/apiErrorHandler';
import { ratingsRecalcFreshness, readCronExecutionHealth } from '@/lib/cronExecutionHealth';
import { getIntegrationsStatus } from '@/lib/integrationsStatusService';
import { logDebug, logError } from '@/lib/log';
import { getServiceClient } from '@/lib/supabaseService';
import { TZ } from '@/lib/time';
import { readLoginCodesHealth, type LoginCodesHealth } from '@/lib/whatsAppCodeDelivery';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type SystemHealthResponse = {
    ok: boolean;
    timestamp: string;
    cronJobs: {
        shifts: {
            ok: boolean;
            openShiftsOlderThan2Days: number;
            lastCheckDate: string;
        };
        ratings: {
            ok: boolean;
            staffLastMetricDate: string | null;
            branchLastMetricDate: string | null;
            bizLastMetricDate: string | null;
            daysSinceLastMetric: number | null;
            /** The last successful recalculate-ratings run (cron_executions); null = never or unreadable. */
            lastSuccessAt: string | null;
        };
    };
    apiMetrics: {
        ok: boolean;
        totalRequests: number;
        errorRate: number;
        avgDuration: number;
        p95Duration: number;
        p99Duration: number;
        recentErrors: number;
    };
    uiErrors: {
        ok: boolean;
        recentErrors: number;
        lastErrorDate: string | null;
    };
    integrations: {
        whatsapp: {
            ok: boolean;
            configured: boolean;
            providerReachable: boolean;
            providerMessage?: string;
            lastSuccessDate: string | null;
            recentFailures: number;
        };
        telegram: {
            ok: boolean;
            configured: boolean;
            providerReachable: boolean;
            providerMessage?: string;
            lastSuccessDate: string | null;
            recentFailures: number;
        };
    };
    /** The last WhatsApp sign-in codes and whether Meta delivered them (B-019); null = could not be read. */
    loginCodes: LoginCodesHealth | null;
};

/**
 * GET /api/admin/system-health
 * Агрегированная панель здоровья системы
 * Объединяет статус cron-задач, API-метрики, ошибки UI и состояние интеграций
 */
export async function GET(_req: Request) {
    return withErrorHandler('SystemHealth', async () => {
        // Role lookup failures answer 503 (requireCurrentSuperAdmin), not 403.
        const access = await requireCurrentSuperAdmin();
        if (!access.ok) return access.response;

        const admin = getServiceClient();
        const now = new Date();
        const twoDaysAgo = new Date(now);
        twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);
        const twoDaysAgoYmd = formatInTimeZone(twoDaysAgo, TZ, 'yyyy-MM-dd');
        const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
        const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

        // 1. Статус cron-задач (смены и рейтинги)
        const { count: openShifts } = await admin
            .from('staff_shifts')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'open')
            .lt('shift_date', twoDaysAgoYmd);

        const [{ data: staffMax }, { data: branchMax }, { data: bizMax }] = await Promise.all([
            admin
                .from('staff_day_metrics')
                .select('metric_date')
                .order('metric_date', { ascending: false })
                .limit(1)
                .maybeSingle(),
            admin
                .from('branch_day_metrics')
                .select('metric_date')
                .order('metric_date', { ascending: false })
                .limit(1)
                .maybeSingle(),
            admin
                .from('biz_day_metrics')
                .select('metric_date')
                .order('metric_date', { ascending: false })
                .limit(1)
                .maybeSingle(),
        ]);

        // Freshness from the recalculate-ratings run record (trackCronExecution): since Ratings v2 a quiet
        // day writes no metric rows, so the newest metric_date above is shown for information only.
        let ratingsRun: ReturnType<typeof ratingsRecalcFreshness> = { lastSuccessAt: null, daysSinceLastRun: null, ok: false };
        try {
            ratingsRun = ratingsRecalcFreshness(await readCronExecutionHealth(admin, now), now);
        } catch (error) {
            logError('SystemHealth', 'Cron health data is unavailable', error);
        }
        const daysSinceLastMetric = ratingsRun.daysSinceLastRun;

        // 2. API-метрики (последний час)

        const { count: recentApiErrors } = await admin
            .from('api_request_metrics')
            .select('id', { count: 'exact', head: true })
            .gte('status_code', 500)
            .gte('created_at', oneHourAgo.toISOString());

        // 3. Server errors of every API route (withErrorHandler); the field keeps its old name.
        const { data: uiErrors } = await admin
            .from('api_request_metrics')
            .select('created_at')
            .gte('status_code', 500)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        const { count: recentUiErrors } = await admin
            .from('api_request_metrics')
            .select('id', { count: 'exact', head: true })
            .gte('status_code', 500)
            .gte('created_at', oneDayAgo.toISOString());

        // 4. Integrations: the mobile sign-in metrics the WhatsApp and Telegram routes actually write
        // (analytics_events). api_request_metrics has no rows for those endpoints.
        const lastEvent = (eventType: string) => admin
            .from('analytics_events')
            .select('created_at')
            .eq('event_type', eventType)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        const failuresSince = (eventType: string) => admin
            .from('analytics_events')
            .select('id', { count: 'exact', head: true })
            .eq('event_type', eventType)
            .gte('created_at', oneDayAgo.toISOString());
        const [
            { data: whatsappLastSuccess },
            { count: whatsappRecentFailures },
            { data: telegramLastSuccess },
            { count: telegramRecentFailures },
        ] = await Promise.all([
            lastEvent('mobile_whatsapp_login_success'),
            failuresSince('mobile_whatsapp_login_failed'),
            lastEvent('telegram_mobile_login_approved'),
            failuresSince('telegram_mobile_login_failed'),
        ]);

        // Global provider credentials and reachability belong to the super-admin
        // operational surface. Business dashboards must not expose this state.
        const [providerHealth, loginCodes] = await Promise.all([getIntegrationsStatus(), readLoginCodesHealth(admin)]);

        // Агрегируем метрики по всем endpoint за последний час
        const { data: allMetrics } = await admin
            .from('api_request_metrics')
            .select('status_code, duration_ms')
            // The measured routes; a «scope:» row is a 5xx of any other route (recordServerError).
            .like('endpoint', '/api/%')
            .gte('created_at', oneHourAgo.toISOString());

        const totalRequests = allMetrics?.length || 0;
        const errorCount = allMetrics?.filter(m => m.status_code >= 400).length || 0;
        const errorRate = totalRequests > 0 ? (errorCount / totalRequests) * 100 : 0;
        
        const durations = allMetrics?.map(m => m.duration_ms).filter((d): d is number => typeof d === 'number' && d > 0) || [];
        durations.sort((a, b) => a - b);
        const avgDuration = durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;
        const p95Index = Math.floor(durations.length * 0.95);
        const p99Index = Math.floor(durations.length * 0.99);
        const p95Duration = durations[p95Index] || 0;
        const p99Duration = durations[p99Index] || 0;

        const apiStats = {
            total_requests: totalRequests,
            error_rate: errorRate,
            avg_duration_ms: avgDuration,
            p95_duration_ms: p95Duration,
            p99_duration_ms: p99Duration,
        };

        const result: SystemHealthResponse = {
            ok: true,
            timestamp: now.toISOString(),
            cronJobs: {
                shifts: {
                    ok: (openShifts ?? 0) === 0,
                    openShiftsOlderThan2Days: openShifts ?? 0,
                    lastCheckDate: formatInTimeZone(now, TZ, 'yyyy-MM-dd'),
                },
                ratings: {
                    ok: ratingsRun.ok,
                    lastSuccessAt: ratingsRun.lastSuccessAt,
                    staffLastMetricDate: staffMax?.metric_date ?? null,
                    branchLastMetricDate: branchMax?.metric_date ?? null,
                    bizLastMetricDate: bizMax?.metric_date ?? null,
                    daysSinceLastMetric,
                },
            },
            apiMetrics: {
                ok: apiStats.error_rate < 5 && (recentApiErrors ?? 0) < 10,
                totalRequests: apiStats.total_requests || 0,
                errorRate: apiStats.error_rate || 0,
                avgDuration: apiStats.avg_duration_ms || 0,
                p95Duration: apiStats.p95_duration_ms || 0,
                p99Duration: apiStats.p99_duration_ms || 0,
                recentErrors: recentApiErrors ?? 0,
            },
            uiErrors: {
                ok: (recentUiErrors ?? 0) < 5,
                recentErrors: recentUiErrors ?? 0,
                lastErrorDate: uiErrors?.created_at ?? null,
            },
            integrations: {
                whatsapp: {
                    ok: providerHealth.whatsapp.ok && (whatsappRecentFailures ?? 0) < 5,
                    configured: providerHealth.whatsapp.configured,
                    providerReachable: providerHealth.whatsapp.ok,
                    providerMessage: providerHealth.whatsapp.message,
                    lastSuccessDate: whatsappLastSuccess?.created_at ?? null,
                    recentFailures: whatsappRecentFailures ?? 0,
                },
                telegram: {
                    ok: providerHealth.telegram.ok && (telegramRecentFailures ?? 0) < 5,
                    configured: providerHealth.telegram.configured,
                    providerReachable: providerHealth.telegram.ok,
                    providerMessage: providerHealth.telegram.message,
                    lastSuccessDate: telegramLastSuccess?.created_at ?? null,
                    recentFailures: telegramRecentFailures ?? 0,
                },
            },
            loginCodes,
        };

        // Общий статус OK, если все компоненты в порядке
        result.ok =
            result.cronJobs.shifts.ok &&
            result.cronJobs.ratings.ok &&
            result.apiMetrics.ok &&
            result.uiErrors.ok &&
            result.integrations.whatsapp.ok &&
            result.integrations.telegram.ok &&
            loginCodes?.ok !== false;

        logDebug('SystemHealth', 'Health check completed', {
            ok: result.ok,
            timestamp: result.timestamp,
        });

        return createSuccessResponse(result);
    });
}

