import { withErrorHandler } from '@/lib/apiErrorHandler';
import { runReadCertificateHttp } from '@/lib/giftCertificatesHttp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** One gift certificate with its uses and its history (the owner). */
export async function GET(req: Request, context: unknown) {
    return withErrorHandler('GiftCertificate', async () => runReadCertificateHttp(req, context));
}
