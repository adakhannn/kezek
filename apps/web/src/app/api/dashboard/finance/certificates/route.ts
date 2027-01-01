import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runCertificateFinanceHttp } from '@/lib/giftCertificatesHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Gift certificates sold, used and refunded in a period, and the advance still owed (the owner). */
export async function GET(req: Request) {
    return withErrorHandler('GiftCertificateFinance', async () => runCertificateFinanceHttp(req));
}
