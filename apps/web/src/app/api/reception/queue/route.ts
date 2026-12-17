import { runDeskQueue, runDeskQueueAdd } from '@/lib/reception/workHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
    return runDeskQueue(req);
}

export async function POST(req: Request) {
    return runDeskQueueAdd(req);
}
