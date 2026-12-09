import { dayOffRoute, runManagerDayOffClaimHttp, runTeamDaysOffBoardHttp } from '@/lib/dayOff/dayOffHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Staff day-off picks, manager board (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(dayOffRoute('DashboardDaysOff', '/api/dashboard/days-off', runTeamDaysOffBoardHttp, { write: false }));

// Staff day-off picks, manager assigns (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(dayOffRoute('DashboardDayOffAssign', '/api/dashboard/days-off', runManagerDayOffClaimHttp, { write: true }));
