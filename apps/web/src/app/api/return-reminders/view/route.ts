import { returnRemindersRoute, runReturnReminderViewHttp } from '@/lib/returnReminders/returnRemindersHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The /rr/<token> page of a return reminder: anonymous, read-only, the token only in the body, per address 10 a
// minute (return reminders CONTRACT §3B); contract in docs/api/CLIENT_AND_AUTH_FLOWS.md.
export const POST = withLocalizedMessages(returnRemindersRoute('ReturnReminderView', '/api/return-reminders/view', runReturnReminderViewHttp, { limit: 'public' }));
