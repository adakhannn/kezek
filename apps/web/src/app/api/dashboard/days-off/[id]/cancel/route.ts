import { dayOffRoute, runManagerDayOffReleaseHttp } from '@/lib/dayOff/dayOffHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Staff day-off picks, manager removes a day (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(dayOffRoute('DashboardDayOffRelease', '/api/dashboard/days-off/[id]/cancel', runManagerDayOffReleaseHttp, { write: true }));
