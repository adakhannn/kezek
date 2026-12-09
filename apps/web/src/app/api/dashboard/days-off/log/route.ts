import { dayOffRoute, runDayOffLogHttp } from '@/lib/dayOff/dayOffHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Staff day-off picks, journal (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(dayOffRoute('DashboardDayOffLog', '/api/dashboard/days-off/log', runDayOffLogHttp, { write: false }));
