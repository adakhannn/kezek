import type { serverReportsRu } from './serverReports.ru';

// English server messages of the owner reports; see serverReports.ru.ts.
export const serverReportsEn: Record<keyof typeof serverReportsRu, string> = {
    'server.reports.rangeInvalid': 'Choose a period of at most 366 days that does not start after it ends.',
    'server.reports.scopeInvalid': 'The branch or master is not in your business.',
    'server.reports.forbidden': 'Reports are available to the owner, admins and managers of the business.',
    'server.reports.failed': 'Could not build the report. Please try again.',
    'server.reports.untitledService': 'Untitled',
    'server.reports.weeklyDigest.unavailable': 'The weekly summary is not available right now. Please try again later.',
    'server.reports.weeklyDigest.forbidden': 'The weekly summary is available to the business owner, admin and manager.',
    'server.reports.weeklyDigest.ownerOnly': 'Only the business owner can turn the weekly summary e-mail on or off.',
    'server.reports.weeklyDigest.invalid': 'Send email_enabled: true or false.',
    'server.reports.weeklyDigest.linkInvalid': 'The link is out of date or invalid. You can turn the e-mail off in the business settings.',
};
