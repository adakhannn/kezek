import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runLineCertificateHttp } from '@/lib/giftCertificatesHttp';
import { RateLimitConfigs, withRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Pays a saved line of an open shift with a gift certificate, or takes it off (the master or the owner). */
export async function POST(req: Request) {
    return withRateLimit(req, RateLimitConfigs.normal, () =>
        withErrorHandler('ShiftCertificate', async () => runLineCertificateHttp(req)),
        '/api/staff/shift/certificate',
    );
}
