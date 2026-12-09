import { withLocalizedMessages } from '@/lib/serverMessages';
import { runStaffSupplyEditHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, master edits an own item (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const PATCH = withLocalizedMessages(suppliesRoute('StaffSupplyEdit', '/api/staff/me/supplies/items/[id]', runStaffSupplyEditHttp, { write: true }));
