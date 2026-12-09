import { dayOffRoute, runStaffDayOffClaimHttp, runStaffDaysOffBoardHttp } from '@/lib/dayOff/dayOffHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Staff day-off picks (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(dayOffRoute('StaffDaysOff', '/api/staff/me/days-off', runStaffDaysOffBoardHttp, { write: false }));

// Staff day-off picks (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(dayOffRoute('StaffDayOffClaim', '/api/staff/me/days-off', runStaffDayOffClaimHttp, { write: true }));
