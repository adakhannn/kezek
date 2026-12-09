import { withLocalizedMessages } from '@/lib/serverMessages';
import { runStaffSupplySuggestHttp, suppliesRoute } from '@/lib/supplies/suppliesHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Supplies, name suggestions (supplies CONTRACT §3); contract in docs/api/BUSINESS_WORKFLOWS.md.
export const GET = withLocalizedMessages(suppliesRoute('StaffSupplySuggest', '/api/staff/me/supplies/suggest', runStaffSupplySuggestHttp, { write: false }));
