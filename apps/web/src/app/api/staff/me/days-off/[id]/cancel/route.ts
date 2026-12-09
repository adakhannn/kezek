import { dayOffRoute, runStaffDayOffCancelHttp } from '@/lib/dayOff/dayOffHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Staff day-off picks (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(dayOffRoute('StaffDayOffCancel', '/api/staff/me/days-off/[id]/cancel', runStaffDayOffCancelHttp, { write: true }));
