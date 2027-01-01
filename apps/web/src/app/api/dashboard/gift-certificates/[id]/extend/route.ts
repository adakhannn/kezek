import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runExtendCertificateHttp } from '@/lib/giftCertificatesHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Makes the term of a gift certificate longer (the owner). */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('ExtendGiftCertificate', async () => runExtendCertificateHttp(req, context)),
        '/api/dashboard/gift-certificates/[id]/extend',
    );
}
