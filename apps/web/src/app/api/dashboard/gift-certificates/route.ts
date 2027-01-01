import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runListCertificatesHttp, runSellCertificateHttp } from '@/lib/giftCertificatesHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The gift certificates of the business and what it owes on them (the owner; docs/GIFT_CERTIFICATES.md). */
export async function GET(req: Request) {
    return withErrorHandler('GiftCertificates', async () => runListCertificatesHttp(req));
}

/** Sells a gift certificate: the business took the money itself, this records it. */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('SellGiftCertificate', async () => runSellCertificateHttp(req)),
        '/api/dashboard/gift-certificates',
    );
}
