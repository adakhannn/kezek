/**
 * The deployment gate of supplies («Закупки», supplies CONTRACT §3, §9): SUPPLIES_ENABLED === 'true', set only after
 * the reviewed migrations (20261225090000/090100) are on the database. Off: every supplies route answers 503
 * service_unavailable before auth, and the cron and the outbox worker do nothing (ARCH I6).
 */
export function suppliesEnabled(): boolean {
    return process.env.SUPPLIES_ENABLED === 'true';
}
