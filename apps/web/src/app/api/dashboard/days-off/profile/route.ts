import { dayOffRoute, runDayOffProfileHttp } from '@/lib/dayOff/dayOffHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Staff day-off picks, mode and limit of masters (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const PUT = withLocalizedMessages(dayOffRoute('DashboardDayOffProfile', '/api/dashboard/days-off/profile', runDayOffProfileHttp, { write: true }));
