import type { serverReportsRu } from './serverReports.ru';

// English server messages of the owner reports; see serverReports.ru.ts.
export const serverReportsEn: Record<keyof typeof serverReportsRu, string> = {
    'server.reports.rangeInvalid': 'Choose a period of at most 366 days that does not start after it ends.',
    'server.reports.scopeInvalid': 'The branch or master is not in your business.',
    'server.reports.forbidden': 'Reports are available to the owner, admins and managers of the business.',
    'server.reports.failed': 'Could not build the report. Please try again.',
    'server.reports.untitledService': 'Untitled',
};
