import { runDeskQueueCallNext } from '@/lib/reception/workHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: unknown) {
    return runDeskQueueCallNext(req, context);
}
