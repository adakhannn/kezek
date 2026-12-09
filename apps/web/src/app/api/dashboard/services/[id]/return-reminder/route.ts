import { returnRemindersRoute, runServiceReturnReminderHttp } from '@/lib/returnReminders/returnRemindersHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Return reminder of a service group (every branch copy; return reminders CONTRACT §3B); contract in
// docs/api/BUSINESS_WORKFLOWS.md.
export const PUT = withLocalizedMessages(returnRemindersRoute('ServiceReturnReminder', '/api/dashboard/services/[id]/return-reminder',
    runServiceReturnReminderHttp, { limit: 'normal' }));
