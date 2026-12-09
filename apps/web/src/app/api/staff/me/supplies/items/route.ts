import { withLocalizedMessages } from '@/lib/serverMessages';
import { runStaffSupplyAddHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, master adds an item (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const POST = withLocalizedMessages(suppliesRoute('StaffSupplyAdd', '/api/staff/me/supplies/items', runStaffSupplyAddHttp, { write: true }));
