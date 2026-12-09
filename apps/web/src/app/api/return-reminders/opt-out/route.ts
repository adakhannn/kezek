import { returnRemindersRoute, runReturnReminderOptOutHttp } from '@/lib/returnReminders/returnRemindersHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// «Больше не напоминать» of a return reminder link (this salon or all): anonymous, per address 10 a minute
// (return reminders CONTRACT §3B); contract in docs/api/CLIENT_AND_AUTH_FLOWS.md.
export const POST = withLocalizedMessages(returnRemindersRoute('ReturnReminderOptOut', '/api/return-reminders/opt-out', runReturnReminderOptOutHttp, { limit: 'public' }));
