import { runDeskVisitJoin } from '@/lib/reception/visitHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
    return runDeskVisitJoin(req);
}
