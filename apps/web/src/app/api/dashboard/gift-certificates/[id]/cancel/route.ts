import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runCancelCertificateHttp } from '@/lib/giftCertificatesHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Records the refund of what is left on a gift certificate, with a reason (the owner). */
export async function POST(req: Request, context: unknown) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('CancelGiftCertificate', async () => runCancelCertificateHttp(req, context)),
        '/api/dashboard/gift-certificates/[id]/cancel',
    );
}
