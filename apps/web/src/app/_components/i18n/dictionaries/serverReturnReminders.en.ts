import type { serverReturnRemindersRu } from './serverReturnReminders.ru';

// English server messages of return reminders; see serverReturnReminders.ru.ts.
export const serverReturnRemindersEn: Record<keyof typeof serverReturnRemindersRu, string> = {
    'server.returnReminders.unavailable': 'Return reminders are not available yet.',
    'server.returnReminders.invalid': 'Not saved: check the reminder setting.',
    'server.returnReminders.days': 'The term must be 7 to 365 days.',
    'server.returnReminders.unauthorized': 'Sign in to change this setting.',
    'server.returnReminders.serviceNotFound': 'Service not found.',
    'server.returnReminders.busy': 'The settings are being updated. Try again in a few seconds.',
    'server.returnReminders.failed': 'Could not complete the action. Please try again.',
};
