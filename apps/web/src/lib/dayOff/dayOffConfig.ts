/**
 * The deployment gate of the staff day-off picks (day-off CONTRACT §4, §10): DAY_OFF_PICKS_ENABLED === 'true',
 * set only after the reviewed migrations are on the database. Off: every day-off route answers 503 and
 * the existing time-off routes keep their pre-feature queries.
 */
export function dayOffPicksEnabled(): boolean {
    return process.env.DAY_OFF_PICKS_ENABLED === 'true';
}
