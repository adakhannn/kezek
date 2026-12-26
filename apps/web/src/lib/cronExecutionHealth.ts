import cronJobs from '@/config/cronJobs.json';

export type CronHealthRow = {
    job: string;
    last_started_at: string | null;
    last_completed_at: string | null;
    last_success_at: string | null;
    last_failure_at: string | null;
    oldest_running_at: string | null;
    running_count: number;
};
type HealthClient = { rpc(name: string): {
    abortSignal: (signal: AbortSignal) => PromiseLike<{ data: unknown; error: unknown }>;
} };
export type CronHealthStatus = ReturnType<typeof evaluateCronHealth>[number];

/**
 * `maxDelaySeconds` is the longest gap between two runs that are sure to happen. The database calls the website only when there is work (migrations
 * 20261231450000 to 20261231570000), so on a quiet day the last run of such a job is its daily one. `booking-notifications` is called at least once an hour:
 * a database that has stopped calling shows there. Work that waits too long is found by readBackgroundQueueHealth and by the open shifts of the health check.
 */
export function evaluateCronHealth(rows: CronHealthRow[], now: Date, env: Record<string, string | undefined>) {
    return cronJobs.map(job => {
        const row = rows.find(item => item.job === job.id);
        const success = row?.last_success_at ? Date.parse(row.last_success_at) : null;
        const failure = row?.last_failure_at ? Date.parse(row.last_failure_at) : null;
        const running = row?.oldest_running_at ? Date.parse(row.oldest_running_at) : null;
        // Several switches: the job serves each of them, so it is off only when all are.
        const disabled = !!job.enabledByEnv && [job.enabledByEnv].flat().every(name => env[name] !== 'true');
        const status = disabled ? 'disabled' : running !== null && now.getTime() - running > 15 * 60_000 ? 'stuck'
            : failure !== null && (success === null || failure > success) ? 'failed'
                : success === null ? running !== null ? 'running' : 'unobserved'
                    : now.getTime() - success > job.maxDelaySeconds * 1000 ? 'overdue' : 'healthy';
        return { job: job.id, status, lastSuccessAt: row?.last_success_at ?? null,
            lastStartedAt: row?.last_started_at ?? null, runningCount: row?.running_count ?? 0 };
    });
}

export async function readCronExecutionHealth(client: HealthClient, now = new Date()) {
    const { data, error } = await client.rpc('read_cron_execution_health').abortSignal(AbortSignal.timeout(3000));
    const dateFields = ['last_started_at', 'last_completed_at', 'last_success_at', 'last_failure_at', 'oldest_running_at'];
    if (error || !Array.isArray(data) || data.some(row => !row || typeof row.job !== 'string'
        || !Number.isSafeInteger(row.running_count) || row.running_count < 0
        || dateFields.some(field => row[field] !== null && (typeof row[field] !== 'string' || !Number.isFinite(Date.parse(row[field])))))) {
        throw new Error('CRON_HEALTH_UNAVAILABLE');
    }
    return evaluateCronHealth(data as CronHealthRow[], now, process.env);
}

/**
 * Freshness of the ratings recalculation, from the cron execution record (trackCronExecution) of
 * `recalculate-ratings`. Since Ratings v2 a quiet day writes no metric rows, so max(metric_date) is no
 * measure of whether the job ran (docs/RATINGS_V2.md «Реализация»).
 */
export function ratingsRecalcFreshness(statuses: Pick<CronHealthStatus, 'job' | 'lastSuccessAt'>[], now: Date) {
    const lastSuccessAt = statuses.find(status => status.job === 'recalculate-ratings')?.lastSuccessAt ?? null;
    const last = lastSuccessAt ? new Date(lastSuccessAt) : null;
    const daysSinceLastRun = last ? Math.floor((now.getTime() - last.getTime()) / (1000 * 60 * 60 * 24)) : null;
    return { lastSuccessAt, daysSinceLastRun, ok: daysSinceLastRun !== null && daysSinceLastRun <= 2 };
}
