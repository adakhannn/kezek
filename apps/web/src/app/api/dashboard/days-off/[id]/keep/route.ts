import { dayOffRoute, runManagerDayOffKeepHttp } from '@/lib/dayOff/dayOffHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Staff day-off picks, manager keeps a conflict (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(dayOffRoute('DashboardDayOffKeep', '/api/dashboard/days-off/[id]/keep', runManagerDayOffKeepHttp, { write: true }));
