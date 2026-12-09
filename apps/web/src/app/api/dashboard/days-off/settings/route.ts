import { dayOffRoute, runDayOffSettingsHttp, runDayOffSettingsUpdateHttp } from '@/lib/dayOff/dayOffHttp';
import { withLocalizedMessages } from '@/lib/serverMessages';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Staff day-off picks, settings (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(dayOffRoute('DashboardDayOffSettingsRead', '/api/dashboard/days-off/settings', runDayOffSettingsHttp, { write: false }));

// Staff day-off picks, settings (day-off CONTRACT §4); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const PUT = withLocalizedMessages(dayOffRoute('DashboardDayOffSettings', '/api/dashboard/days-off/settings', runDayOffSettingsUpdateHttp, { write: true }));
