import { withLocalizedMessages } from '@/lib/serverMessages';
import { runSupplySettingsHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, business settings (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const PUT = withLocalizedMessages(suppliesRoute('DashboardSupplySettings', '/api/dashboard/supplies/settings', runSupplySettingsHttp, { write: true }));
