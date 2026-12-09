import 'server-only';

/**
 * Server-side visibility of the owner's return-reminder settings (return reminders CONTRACT §1, §5B): the
 * same flag the routes check (`RETURN_REMINDERS_ENABLED === 'true'`). Off → the settings card and the
 * service block are not rendered at all; on → they read their routes and still hide on a 503.
 */
export function returnRemindersUiEnabled(): boolean {
    return process.env.RETURN_REMINDERS_ENABLED === 'true';
}
