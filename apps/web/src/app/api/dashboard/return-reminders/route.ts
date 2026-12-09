import {
    returnRemindersRoute,
    runDashboardReturnRemindersHttp,
    runDashboardReturnRemindersUpdateHttp,
} from '@/lib/returnReminders/returnRemindersHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Return reminders, the owner's switch, default term and 30-day numbers (return reminders CONTRACT §3B);
// contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(returnRemindersRoute('DashboardReturnReminders', '/api/dashboard/return-reminders',
    (req) => runDashboardReturnRemindersHttp(req), { limit: 'none' }));
export const PUT = withLocalizedMessages(returnRemindersRoute('DashboardReturnRemindersUpdate', '/api/dashboard/return-reminders',
    runDashboardReturnRemindersUpdateHttp, { limit: 'normal' }));
