import {
    returnRemindersRoute,
    runMeReturnRemindersHttp,
    runMeReturnRemindersUpdateHttp,
} from '@/lib/returnReminders/returnRemindersHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The profile switch «Напоминать о повторном визите» (return reminders CONTRACT §3B); contract in
// docs/api/CLIENT_AND_AUTH_FLOWS.md.
export const GET = withLocalizedMessages(returnRemindersRoute('MeReturnReminders', '/api/me/return-reminders', runMeReturnRemindersHttp, { limit: 'none' }));
export const PUT = withLocalizedMessages(returnRemindersRoute('MeReturnRemindersUpdate', '/api/me/return-reminders', runMeReturnRemindersUpdateHttp, { limit: 'normal' }));
