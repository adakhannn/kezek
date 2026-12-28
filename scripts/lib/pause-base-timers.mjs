/**
 * A local base has timers of its own (pg_cron), as production has: every five minutes one of them ends the forgotten
 * tickets of the live queue, every minute another one ends the holds that ran out. A check that commits its rows and then
 * asks for the same work itself lost the race with them about once in a hundred runs, always on a round minute. They
 * rest while it runs.
 * @param {(text: string) => string} sql runs a statement on the local stack and returns its output
 * @returns {() => void} starts again exactly the timers that were on
 */
export function pauseBaseTimers(sql) {
    if (sql("select to_regclass('cron.job') is null;") === 't') return () => {};
    const jobs = sql("select coalesce(string_agg(jobid::text, ',' order by jobid), '') from cron.job where active;");
    if (!jobs) return () => {};
    const turn = active => sql(`select count(cron.alter_job(jobid, active := ${active})) from cron.job where jobid in (${jobs});`);
    turn(false);
    return () => { turn(true); };
}
