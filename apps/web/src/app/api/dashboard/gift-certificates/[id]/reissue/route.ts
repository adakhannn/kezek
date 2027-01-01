import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runReissueCertificateHttp } from '@/lib/giftCertificatesHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Gives a lost gift certificate a new code; the old one stops at once (the owner). */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('ReissueGiftCertificate', async () => runReissueCertificateHttp(req, context)),
        '/api/dashboard/gift-certificates/[id]/reissue',
    );
}
