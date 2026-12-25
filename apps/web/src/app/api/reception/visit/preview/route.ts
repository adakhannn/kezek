import { runDeskVisitPreview } from '@/lib/reception/visitHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    return runDeskVisitPreview(req);
}
