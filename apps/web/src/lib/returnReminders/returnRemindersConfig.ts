/**
 * Return reminders («Пора вернуться», docs/RETURN_REMINDERS.md) are off until RETURN_REMINDERS_ENABLED is 'true':
 * every route answers 503 service_unavailable before auth, the booking worker queues nothing and closes a queued
 * reminder as obsolete 'feature_disabled', and the service payload has no return_reminder field.
 */
export function returnRemindersEnabled(): boolean {
    return process.env.RETURN_REMINDERS_ENABLED === 'true';
}
