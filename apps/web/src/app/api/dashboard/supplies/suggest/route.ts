import { withLocalizedMessages } from '@/lib/serverMessages';
import { runDashboardSupplySuggestHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, name suggestions (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(suppliesRoute('DashboardSupplySuggest', '/api/dashboard/supplies/suggest', runDashboardSupplySuggestHttp, { write: false }));
