import { withLocalizedMessages } from '@/lib/serverMessages';
import { runSupplyRoundUpdateHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, planned date and note of the current round (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const PATCH = withLocalizedMessages(suppliesRoute('DashboardSupplyRound', '/api/dashboard/supplies/round', runSupplyRoundUpdateHttp, { write: true }));
